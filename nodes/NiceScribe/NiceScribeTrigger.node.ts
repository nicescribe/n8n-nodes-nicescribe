import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import {
	applyFolderQuery,
	computePollDiff,
	getFoldersLoadOptions,
	MAX_POLL_PAGES,
	niceScribeApiRequest,
	type NiceScribeAiState,
	type NiceScribeFile,
	type NiceScribeFileListResponse,
	type PollStaticState,
} from './GenericFunctions';

type TriggerTranscriptFormat = 'none' | 'md' | 'txt' | 'srt' | 'vtt' | 'json';

export class NiceScribeTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'NiceScribe Trigger',
		name: 'niceScribeTrigger',
		icon: {
			light: 'file:nicescribe.svg',
			dark: 'file:nicescribe.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Triggers when a new NiceScribe transcription completes',
		defaults: {
			name: 'NiceScribe Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'niceScribeOAuth2Api',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Trigger On',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Transcript Ready',
						value: 'transcriptReady',
						description: 'Triggers when a transcription finishes and reaches ready status',
					},
				],
				default: 'transcriptReady',
			},
			{
				displayName: 'Folder Name or ID',
				name: 'folderId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getFolders',
				},
				default: '',
				description:
					'Optionally limit polling to a specific folder. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Include Transcript',
				name: 'includeTranscript',
				type: 'options',
				options: [
					{
						name: 'JSON',
						value: 'json',
					},
					{
						name: 'Markdown',
						value: 'md',
					},
					{
						name: 'None',
						value: 'none',
					},
					{
						name: 'Plain Text',
						value: 'txt',
					},
					{
						name: 'SRT Subtitles',
						value: 'srt',
					},
					{
						name: 'VTT Subtitles',
						value: 'vtt',
					},
				],
				default: 'none',
				description: 'Optionally fetch and attach the transcript content to each emitted item',
			},
			{
				displayName: 'Include AI Summary',
				name: 'includeAiSummary',
				type: 'boolean',
				default: false,
				description: 'Whether to fetch saved AI outputs for each completed transcript',
			},
			{
				displayName: 'Transcript Options',
				name: 'transcriptOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						includeTranscript: ['md', 'srt', 'txt', 'vtt'],
					},
				},
				options: [
					{
						displayName: 'Include Speaker Names',
						name: 'speakerNames',
						type: 'boolean',
						default: true,
						description: 'Whether to include speaker labels in the transcript text',
					},
					{
						displayName: 'Include Timestamps',
						name: 'timestamps',
						type: 'boolean',
						default: true,
						description: 'Whether to include timestamps in the transcript text',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			getFolders: getFoldersLoadOptions,
		},
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const folderId = this.getNodeParameter('folderId', '') as string;
		const includeTranscript = this.getNodeParameter(
			'includeTranscript',
			'none',
		) as TriggerTranscriptFormat;
		const includeAiSummary = this.getNodeParameter('includeAiSummary', false) as boolean;
		const transcriptOptions = this.getNodeParameter('transcriptOptions', {}) as {
			timestamps?: boolean;
			speakerNames?: boolean;
		};

		const staticData = this.getWorkflowStaticData('node') as PollStaticState;
		const isManual = this.getMode() === 'manual';

		const fetchedFiles: NiceScribeFile[] = [];
		const maxPages = isManual ? 1 : MAX_POLL_PAGES;
		let page = 1;
		let pageCount = 1;

		while (page <= pageCount && page <= maxPages) {
			const qs: IDataObject = {
				status: 'ready',
				sort: 'createdAt',
				dir: 'desc',
				page,
			};
			applyFolderQuery(qs, folderId);

			const response = await niceScribeApiRequest<NiceScribeFileListResponse>(
				this,
				'GET',
				'/api/v1/files',
				qs,
			);
			const batch = Array.isArray(response.files) ? response.files : [];
			fetchedFiles.push(...batch);
			pageCount = typeof response.pageCount === 'number' ? response.pageCount : page;

			if (batch.length === 0) {
				break;
			}
			// Stop paginating once we encounter an already-seen ID during regular polling.
			if (!isManual && Array.isArray(staticData.seenIds)) {
				const seenSet = new Set(staticData.seenIds);
				if (batch.some((file) => seenSet.has(file.id))) {
					break;
				}
			}
			page += 1;
		}

		let filesToEmit: NiceScribeFile[];
		if (isManual) {
			const latestReady = fetchedFiles.find((file) => file.status === 'ready');
			filesToEmit = latestReady ? [latestReady] : [];
		} else {
			const diff = computePollDiff(fetchedFiles, staticData);
			staticData.seenIds = diff.nextSeenIds;
			if (diff.nextLastCompletedAt) {
				staticData.lastCompletedAt = diff.nextLastCompletedAt;
			}
			if (diff.initialized || diff.newFiles.length === 0) {
				return null;
			}
			filesToEmit = diff.newFiles;
		}

		if (filesToEmit.length === 0) {
			return null;
		}

		const enrichedItems: IDataObject[] = [];
		for (const file of filesToEmit) {
			const payload: IDataObject = { ...file };

			if (includeTranscript !== 'none') {
				const qs: IDataObject = { format: includeTranscript };
				if (includeTranscript !== 'json') {
					qs.timestamps = String(transcriptOptions.timestamps ?? true);
					qs.speakerNames = String(transcriptOptions.speakerNames ?? true);
				}

				if (includeTranscript === 'json') {
					payload.transcript = await niceScribeApiRequest<IDataObject>(
						this,
						'GET',
						`/api/v1/files/${encodeURIComponent(file.id)}/transcript`,
						qs,
					);
				} else {
					const text = await niceScribeApiRequest<string>(
						this,
						'GET',
						`/api/v1/files/${encodeURIComponent(file.id)}/transcript`,
						qs,
						{
							json: false,
							encoding: 'text',
						},
					);
					payload.transcript = typeof text === 'string' ? text : String(text ?? '');
					payload.transcriptFormat = includeTranscript;
				}
			}

			if (includeAiSummary) {
				const aiState = await niceScribeApiRequest<NiceScribeAiState>(
					this,
					'GET',
					`/api/v1/files/${encodeURIComponent(file.id)}/ai`,
				);
				payload.aiSummary =
					aiState.outputs?.summary?.content ?? aiState.outputs?.detailed_summary?.content ?? null;
				payload.aiOutputs = aiState.outputs ?? {};
			}

			enrichedItems.push(payload);
		}

		return [this.helpers.returnJsonArray(enrichedItems)];
	}
}

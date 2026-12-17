import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import {
	applyFolderQuery,
	buildExportFileName,
	buildTranscriptionOptions,
	EXPORT_CONTENT_TYPES,
	getDestinationFoldersLoadOptions,
	getFoldersLoadOptions,
	MAX_LIST_PAGES,
	niceScribeApiRequest,
	uploadBinaryToNiceScribe,
	type NiceScribeAiState,
	type NiceScribeExportFormat,
	type NiceScribeFile,
	type NiceScribeFileListResponse,
	type NiceScribeFolder,
	type NiceScribeSearchResponse,
} from './GenericFunctions';

const BINARY_ONLY_FORMATS = new Set<NiceScribeExportFormat>(['docx', 'pdf']);

export class NiceScribe implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'NiceScribe',
		name: 'niceScribe',
		icon: {
			light: 'file:nicescribe.svg',
			dark: 'file:nicescribe.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Transcribe audio/video files or URLs and read transcripts, exports, folders, search results, and AI summaries from NiceScribe',
		defaults: {
			name: 'NiceScribe',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'niceScribeOAuth2Api',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'AI Summary',
						value: 'aiSummary',
					},
					{
						name: 'Folder',
						value: 'folder',
					},
					{
						name: 'Transcript',
						value: 'transcript',
					},
				],
				default: 'transcript',
			},

			// ----------------------------------
			//         Transcript operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['transcript'],
					},
				},
				options: [
					{
						name: 'Get Content',
						value: 'getContent',
						description: 'Get transcript text, JSON segments, or exported file',
						action: 'Get transcript content',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Get many transcripts',
						action: 'Get many transcripts',
					},
					{
						name: 'Get Metadata',
						value: 'getMetadata',
						description: 'Get metadata and status for a transcript',
						action: 'Get transcript metadata',
					},
					{
						name: 'Search',
						value: 'search',
						description: 'Search across ready transcripts',
						action: 'Search transcripts',
					},
					{
						name: 'Transcribe File',
						value: 'transcribeFile',
						description: 'Upload a binary audio (up to 100 MB) or video (up to 500 MB) file and start transcription',
						action: 'Transcribe a file',
					},
					{
						name: 'Transcribe URL',
						value: 'transcribeUrl',
						description: 'Submit a public audio or video URL for transcription',
						action: 'Transcribe a URL',
					},
				],
				default: 'getAll',
			},

			// ----------------------------------
			//         Folder operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['folder'],
					},
				},
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Get many folders',
						action: 'Get many folders',
					},
				],
				default: 'getAll',
			},

			// ----------------------------------
			//         AI Summary operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['aiSummary'],
					},
				},
				options: [
					{
						name: 'Get Saved Outputs',
						value: 'getSavedOutputs',
						description: 'Get saved AI summaries and Q&A outputs for a transcript',
						action: 'Get saved AI outputs',
					},
				],
				default: 'getSavedOutputs',
			},

			// ----------------------------------
			//         Shared File ID field
			// ----------------------------------
			{
				displayName: 'File ID',
				name: 'fileId',
				type: 'string',
				required: true,
				default: '',
				placeholder: '019a0000-0000-7000-8000-000000000001',
				description: 'The UUID of the NiceScribe file',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getMetadata', 'getContent'],
					},
				},
			},
			{
				displayName: 'File ID',
				name: 'fileId',
				type: 'string',
				required: true,
				default: '',
				placeholder: '019a0000-0000-7000-8000-000000000001',
				description: 'The UUID of the NiceScribe file',
				displayOptions: {
					show: {
						resource: ['aiSummary'],
						operation: ['getSavedOutputs'],
					},
				},
			},

			// ----------------------------------
			//         transcript:getAll
			// ----------------------------------
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getAll'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 500,
				},
				default: 50,
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getAll'],
						returnAll: [false],
					},
				},
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getAll'],
					},
				},
				options: [
					{
						displayName: 'Folder Name or ID',
						name: 'folderId',
						type: 'options',
						typeOptions: {
							loadOptionsMethod: 'getFolders',
						},
						default: '',
						description:
							'Filter transcripts by folder. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Sort By',
						name: 'sort',
						type: 'options',
						options: [
							{
								name: 'Created At',
								value: 'createdAt',
							},
							{
								name: 'Duration',
								value: 'duration',
							},
							{
								name: 'Name',
								value: 'name',
							},
							{
								name: 'Status',
								value: 'status',
							},
						],
						default: 'createdAt',
						description: 'Field to sort transcripts by',
					},
					{
						displayName: 'Sort Direction',
						name: 'dir',
						type: 'options',
						options: [
							{
								name: 'Ascending',
								value: 'asc',
							},
							{
								name: 'Descending',
								value: 'desc',
							},
						],
						default: 'desc',
						description: 'Direction to sort results',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'options',
						options: [
							{
								name: 'All',
								value: '',
							},
							{
								name: 'Failed',
								value: 'failed',
							},
							{
								name: 'Processing',
								value: 'processing',
							},
							{
								name: 'Ready',
								value: 'ready',
							},
						],
						default: '',
						description: 'Filter by transcription status',
					},
				],
			},

			// ----------------------------------
			//         transcript:getContent
			// ----------------------------------
			{
				displayName: 'Format',
				name: 'format',
				type: 'options',
				options: [
					{
						name: 'CSV',
						value: 'csv',
					},
					{
						name: 'DOCX',
						value: 'docx',
					},
					{
						name: 'JSON',
						value: 'json',
					},
					{
						name: 'Markdown',
						value: 'md',
					},
					{
						name: 'PDF',
						value: 'pdf',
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
				default: 'md',
				description: 'Export format for the transcript',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getContent'],
					},
				},
			},
			{
				displayName: 'Include Binary File',
				name: 'includeBinary',
				type: 'boolean',
				default: false,
				description: 'Whether to also attach the exported transcript as binary file data',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getContent'],
						format: ['csv', 'md', 'srt', 'txt', 'vtt'],
					},
				},
			},
			{
				displayName: 'Binary Property',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				description: 'Name of the binary property to write the exported file into',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getContent'],
						format: ['docx', 'pdf'],
					},
				},
			},
			{
				displayName: 'Binary Property',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				description: 'Name of the binary property to write the exported file into',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getContent'],
						format: ['csv', 'md', 'srt', 'txt', 'vtt'],
						includeBinary: [true],
					},
				},
			},
			{
				displayName: 'Export Options',
				name: 'exportOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['getContent'],
						format: ['csv', 'docx', 'md', 'pdf', 'srt', 'txt', 'vtt'],
					},
				},
				options: [
					{
						displayName: 'Break At Sentences',
						name: 'breakAtSentences',
						type: 'boolean',
						default: true,
						description: 'Whether to prefer breaking subtitle cues at sentence boundaries',
					},
					{
						displayName: 'Include Speaker Names',
						name: 'speakerNames',
						type: 'boolean',
						default: true,
						description: 'Whether to include speaker labels in the exported transcript',
					},
					{
						displayName: 'Include Timestamps',
						name: 'timestamps',
						type: 'boolean',
						default: true,
						description: 'Whether to include timestamps in the exported transcript',
					},
					{
						displayName: 'Max Characters Per Cue',
						name: 'characters',
						type: 'number',
						typeOptions: {
							minValue: 1,
							maxValue: 1000,
						},
						default: 80,
						description: 'Maximum characters per subtitle cue (SRT and VTT)',
					},
					{
						displayName: 'Max Seconds Per Cue',
						name: 'seconds',
						type: 'number',
						typeOptions: {
							minValue: 0.1,
							maxValue: 60,
						},
						default: 10,
						description: 'Maximum duration in seconds per subtitle cue (SRT and VTT)',
					},
					{
						displayName: 'Max Words Per Cue',
						name: 'words',
						type: 'number',
						typeOptions: {
							minValue: 1,
							maxValue: 100,
						},
						default: 8,
						description: 'Maximum words per subtitle cue (SRT and VTT)',
					},
				],
			},

			// ----------------------------------
			//         transcript:search
			// ----------------------------------
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'quarterly roadmap',
				description: 'Search text matched against file names and transcript segments (1–200 characters)',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['search'],
					},
				},
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['search'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 100,
				},
				default: 50,
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['search'],
						returnAll: [false],
					},
				},
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['search'],
					},
				},
				options: [
					{
						displayName: 'Cursor',
						name: 'cursor',
						type: 'string',
						default: '',
						description: 'Pagination cursor returned by a previous search response',
					},
				],
			},

			// ----------------------------------
			//         transcript:transcribeFile
			// ----------------------------------
			{
				displayName: 'Input Binary Field',
				name: 'inputBinaryPropertyName',
				type: 'string',
				required: true,
				default: 'data',
				description: 'Name of the binary property containing the audio or video file to upload',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['transcribeFile'],
					},
				},
			},

			// ----------------------------------
			//         transcript:transcribeUrl
			// ----------------------------------
			{
				displayName: 'Media URL',
				name: 'mediaUrl',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://www.youtube.com/watch?v=... or https://example.com/audio.mp3',
				description:
					'Public HTTP(S) audio or video link (YouTube, Google Drive, Dropbox, Facebook, X, or a direct media file URL; playlists, live streams, and login-gated pages are not supported)',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['transcribeUrl'],
					},
				},
			},

			// ----------------------------------
			//         Shared transcription options
			// ----------------------------------
			{
				displayName: 'Transcription Options',
				name: 'transcriptionOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['transcribeFile', 'transcribeUrl'],
					},
				},
				options: [
					{
						displayName: 'File Name',
						name: 'name',
						type: 'string',
						default: '',
						description: 'Optional display name for the created transcript in NiceScribe',
					},
					{
						displayName: 'Folder Name or ID',
						name: 'folderId',
						type: 'options',
						typeOptions: {
							loadOptionsMethod: 'getDestinationFolders',
						},
						default: '',
						description:
							'Folder to place the new transcript in. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						description: 'Optional key to prevent duplicate submissions when a workflow retries',
					},
					{
						displayName: 'Language',
						name: 'language',
						type: 'string',
						default: '',
						placeholder: 'en, zh, ja (leave blank for auto-detect)',
						description: 'Optional ISO language code for transcription; leave blank to auto-detect',
					},
					{
						displayName: 'Restore Audio',
						name: 'restoreAudio',
						type: 'boolean',
						default: false,
						description: 'Whether to apply audio restoration and noise reduction before transcription',
					},
					{
						displayName: 'Speakers',
						name: 'speakers',
						type: 'options',
						options: [
							{
								name: '2 Speakers',
								value: '2',
							},
							{
								name: '3 Speakers',
								value: '3',
							},
							{
								name: '4 Speakers',
								value: '4',
							},
							{
								name: '5 Speakers',
								value: '5',
							},
							{
								name: '6 Speakers',
								value: '6',
							},
							{
								name: '7 Speakers',
								value: '7',
							},
							{
								name: '8 Speakers',
								value: '8',
							},
							{
								name: 'Auto-Detect',
								value: 'auto',
							},
							{
								name: 'Off',
								value: 'off',
							},
						],
						default: 'off',
						description: 'Speaker diarization setting for labeling distinct speakers',
					},
					{
						displayName: 'Translate to English',
						name: 'translate',
						type: 'boolean',
						default: false,
						description: 'Whether to translate spoken audio into English during transcription',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			getFolders: getFoldersLoadOptions,
			getDestinationFolders: getDestinationFoldersLoadOptions,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'transcript') {
					if (operation === 'getAll') {
						const returnAll = this.getNodeParameter('returnAll', i) as boolean;
						const limit = returnAll ? MAX_LIST_PAGES * 50 : (this.getNodeParameter('limit', i) as number);
						const filters = this.getNodeParameter('filters', i, {}) as {
							folderId?: string;
							status?: string;
							sort?: string;
							dir?: string;
						};

						const collected: NiceScribeFile[] = [];
						let page = 1;
						let pageCount = 1;

						while (page <= pageCount && page <= MAX_LIST_PAGES && collected.length < limit) {
							const qs: IDataObject = { page };
							if (filters.status) {
								qs.status = filters.status;
							}
							if (filters.sort) {
								qs.sort = filters.sort;
							}
							if (filters.dir) {
								qs.dir = filters.dir;
							}
							applyFolderQuery(qs, filters.folderId);

							const typed = await niceScribeApiRequest<NiceScribeFileListResponse>(
								this,
								'GET',
								'/api/v1/files',
								qs,
								{},
								i,
							);
							const batch = Array.isArray(typed.files) ? typed.files : [];
							collected.push(...batch);
							pageCount = typeof typed.pageCount === 'number' ? typed.pageCount : page;
							if (batch.length === 0) {
								break;
							}
							page += 1;
						}

						const results = collected.slice(0, limit);
						for (const file of results) {
							returnData.push({
								json: file,
								pairedItem: { item: i },
							});
						}
					} else if (operation === 'getMetadata') {
						const fileId = (this.getNodeParameter('fileId', i) as string).trim();
						if (!fileId) {
							throw new NodeOperationError(this.getNode(), 'File ID is required', { itemIndex: i });
						}
						const response = await niceScribeApiRequest<{ file?: IDataObject } & IDataObject>(
							this,
							'GET',
							`/api/v1/files/${encodeURIComponent(fileId)}`,
							{},
							{},
							i,
						);
						const file = (response.file ?? response) as IDataObject;
						returnData.push({
							json: file,
							pairedItem: { item: i },
						});
					} else if (operation === 'getContent') {
						const fileId = (this.getNodeParameter('fileId', i) as string).trim();
						if (!fileId) {
							throw new NodeOperationError(this.getNode(), 'File ID is required', { itemIndex: i });
						}
						const format = this.getNodeParameter('format', i) as NiceScribeExportFormat;
						const exportOptions = this.getNodeParameter('exportOptions', i, {}) as {
							timestamps?: boolean;
							speakerNames?: boolean;
							words?: number;
							seconds?: number;
							characters?: number;
							breakAtSentences?: boolean;
						};

						const qs: IDataObject = { format };
						if (format !== 'json') {
							if (typeof exportOptions.timestamps === 'boolean') {
								qs.timestamps = String(exportOptions.timestamps);
							}
							if (typeof exportOptions.speakerNames === 'boolean') {
								qs.speakerNames = String(exportOptions.speakerNames);
							}
							if (typeof exportOptions.breakAtSentences === 'boolean') {
								qs.breakAtSentences = String(exportOptions.breakAtSentences);
							}
							if (typeof exportOptions.words === 'number') {
								qs.words = exportOptions.words;
							}
							if (typeof exportOptions.seconds === 'number') {
								qs.seconds = exportOptions.seconds;
							}
							if (typeof exportOptions.characters === 'number') {
								qs.characters = exportOptions.characters;
							}
						}

						if (format === 'json') {
							const transcript = await niceScribeApiRequest<IDataObject>(
								this,
								'GET',
								`/api/v1/files/${encodeURIComponent(fileId)}/transcript`,
								qs,
								{},
								i,
							);
							returnData.push({
								json: transcript,
								pairedItem: { item: i },
							});
						} else if (BINARY_ONLY_FORMATS.has(format)) {
							const binaryPropertyName = this.getNodeParameter('binaryPropertyName', i, 'data') as string;
							const raw = await niceScribeApiRequest<Buffer | ArrayBuffer | Uint8Array>(
								this,
								'GET',
								`/api/v1/files/${encodeURIComponent(fileId)}/transcript`,
								qs,
								{
									json: false,
									encoding: 'arraybuffer',
								},
								i,
							);
							const buffer = Buffer.isBuffer(raw)
								? raw
								: raw instanceof ArrayBuffer
									? Buffer.from(raw)
									: Buffer.from(raw);
							const fileName = buildExportFileName(fileId, format);
							const binaryData: IBinaryData = await this.helpers.prepareBinaryData(
								buffer,
								fileName,
								EXPORT_CONTENT_TYPES[format],
							);
							returnData.push({
								json: {
									fileId,
									format,
									fileName,
									mimeType: EXPORT_CONTENT_TYPES[format],
									sizeBytes: buffer.byteLength,
								},
								binary: {
									[binaryPropertyName]: binaryData,
								},
								pairedItem: { item: i },
							});
						} else {
							const includeBinary = this.getNodeParameter('includeBinary', i, false) as boolean;
							const rawContent = await niceScribeApiRequest<string>(
								this,
								'GET',
								`/api/v1/files/${encodeURIComponent(fileId)}/transcript`,
								qs,
								{
									json: false,
									encoding: 'text',
								},
								i,
							);
							const content = typeof rawContent === 'string' ? rawContent : String(rawContent ?? '');
							const item: INodeExecutionData = {
								json: {
									fileId,
									format,
									content,
								},
								pairedItem: { item: i },
							};
							if (includeBinary) {
								const binaryPropertyName = this.getNodeParameter('binaryPropertyName', i, 'data') as string;
								const fileName = buildExportFileName(fileId, format);
								const binaryData: IBinaryData = await this.helpers.prepareBinaryData(
									Buffer.from(content, 'utf8'),
									fileName,
									EXPORT_CONTENT_TYPES[format],
								);
								item.binary = {
									[binaryPropertyName]: binaryData,
								};
							}
							returnData.push(item);
						}
					} else if (operation === 'search') {
						const query = (this.getNodeParameter('query', i) as string).trim();
						if (!query) {
							throw new NodeOperationError(this.getNode(), 'Search query is required', {
								itemIndex: i,
							});
						}
						const returnAll = this.getNodeParameter('returnAll', i) as boolean;
						const limit = returnAll ? MAX_LIST_PAGES * 20 : (this.getNodeParameter('limit', i) as number);
						const additionalFields = this.getNodeParameter('additionalFields', i, {}) as {
							cursor?: string;
						};

						const collected: IDataObject[] = [];
						let cursor: string | undefined = additionalFields.cursor?.trim() || undefined;
						let pagesFetched = 0;

						while (pagesFetched < MAX_LIST_PAGES && collected.length < limit) {
							const qs: IDataObject = { q: query };
							if (cursor) {
								qs.cursor = cursor;
							}
							const response = await niceScribeApiRequest<NiceScribeSearchResponse>(
								this,
								'GET',
								'/api/v1/search',
								qs,
								{},
								i,
							);
							const matches = Array.isArray(response.files) ? response.files : [];
							for (const match of matches) {
								collected.push({
									...match,
									nextCursor: response.nextCursor,
								});
							}
							pagesFetched += 1;
							cursor = response.nextCursor ?? undefined;
							if (!cursor || matches.length === 0) {
								break;
							}
						}

						for (const match of collected.slice(0, limit)) {
							returnData.push({
								json: match,
								pairedItem: { item: i },
							});
						}
					} else if (operation === 'transcribeFile') {
						const inputBinaryPropertyName = (
							this.getNodeParameter('inputBinaryPropertyName', i, 'data') as string
						).trim();
						if (!inputBinaryPropertyName) {
							throw new NodeOperationError(this.getNode(), 'Input Binary Field is required', {
								itemIndex: i,
							});
						}
						const opts = this.getNodeParameter('transcriptionOptions', i, {}) as {
							name?: string;
							folderId?: string;
							idempotencyKey?: string;
							language?: string;
							speakers?: string;
							translate?: boolean;
							restoreAudio?: boolean;
						};

						const binaryMeta = this.helpers.assertBinaryData(i, inputBinaryPropertyName);
						const buffer = await this.helpers.getBinaryDataBuffer(i, inputBinaryPropertyName);
						const rawName = opts.name?.trim() || binaryMeta.fileName?.trim() || 'audio.mp3';
						const contentType = binaryMeta.mimeType?.trim() || 'application/octet-stream';
						const idempotencyKey = opts.idempotencyKey?.trim() || undefined;

						const upload = await uploadBinaryToNiceScribe(
							this,
							{
								buffer,
								fileName: rawName,
								contentType,
								idempotencyKey,
							},
							i,
						);

						const payload: IDataObject = {
							uploadId: upload.id,
							options: buildTranscriptionOptions(opts) as unknown as IDataObject,
						};
						if (opts.name?.trim()) {
							payload.name = opts.name.trim();
						}
						if (opts.folderId?.trim()) {
							payload.folderId = opts.folderId.trim();
						}

						const response = await niceScribeApiRequest<{ file?: IDataObject } & IDataObject>(
							this,
							'POST',
							'/api/v1/files',
							{},
							{ body: payload },
							i,
						);
						returnData.push({
							json: (response.file ?? response) as IDataObject,
							pairedItem: { item: i },
						});
					} else if (operation === 'transcribeUrl') {
						const mediaUrl = (this.getNodeParameter('mediaUrl', i) as string).trim();
						if (!mediaUrl || !/^https?:\/\//i.test(mediaUrl)) {
							throw new NodeOperationError(
								this.getNode(),
								'Media URL must be a valid http:// or https:// URL',
								{ itemIndex: i },
							);
						}
						if (mediaUrl.length > 2048) {
							throw new NodeOperationError(
								this.getNode(),
								'Media URL must be at most 2,048 characters',
								{ itemIndex: i },
							);
						}
						const opts = this.getNodeParameter('transcriptionOptions', i, {}) as {
							name?: string;
							folderId?: string;
							idempotencyKey?: string;
							language?: string;
							speakers?: string;
							translate?: boolean;
							restoreAudio?: boolean;
						};

						const payload: IDataObject = {
							url: mediaUrl,
							options: buildTranscriptionOptions(opts) as unknown as IDataObject,
						};
						if (opts.name?.trim()) {
							payload.name = opts.name.trim();
						}
						if (opts.folderId?.trim()) {
							payload.folderId = opts.folderId.trim();
						}

						const headers: IDataObject = {};
						if (opts.idempotencyKey?.trim()) {
							headers['Idempotency-Key'] = opts.idempotencyKey.trim();
						}

						const response = await niceScribeApiRequest<{ file?: IDataObject } & IDataObject>(
							this,
							'POST',
							'/api/v1/files',
							{},
							{
								body: payload,
								headers,
							},
							i,
						);
						returnData.push({
							json: (response.file ?? response) as IDataObject,
							pairedItem: { item: i },
						});
					}
				} else if (resource === 'folder') {
					if (operation === 'getAll') {
						const response = await niceScribeApiRequest<{ folders?: NiceScribeFolder[] }>(
							this,
							'GET',
							'/api/v1/folders',
							{},
							{},
							i,
						);
						const folders = Array.isArray(response.folders) ? response.folders : [];
						for (const folder of folders) {
							returnData.push({
								json: folder,
								pairedItem: { item: i },
							});
						}
					}
				} else if (resource === 'aiSummary') {
					if (operation === 'getSavedOutputs') {
						const fileId = (this.getNodeParameter('fileId', i) as string).trim();
						if (!fileId) {
							throw new NodeOperationError(this.getNode(), 'File ID is required', { itemIndex: i });
						}
						const state = await niceScribeApiRequest<NiceScribeAiState>(
							this,
							'GET',
							`/api/v1/files/${encodeURIComponent(fileId)}/ai`,
							{},
							{},
							i,
						);
						returnData.push({
							json: {
								fileId,
								...state,
							},
							pairedItem: { item: i },
						});
					}
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: (error as Error).message,
						},
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error.message, {
						itemIndex: i,
						description: error.description ?? undefined,
					});
				}
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, {
						message: error.message,
						description: error.description ?? undefined,
						httpCode: error.httpCode ?? undefined,
						itemIndex: i,
					});
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

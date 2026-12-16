import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export const API_BASE_URL = 'https://nicescribe.com';
export const CREDENTIAL_NAME = 'niceScribeOAuth2Api';
export const UNCATEGORIZED_FOLDER_VALUE = '__uncategorized__';
export const MAX_SEEN_IDS = 200;
export const MAX_LIST_PAGES = 10;
export const MAX_POLL_PAGES = 4;
export const SIGN_PARTS_BATCH_SIZE = 100;

export interface NiceScribeFile extends IDataObject {
	id: string;
	name: string;
	folderId: string | null;
	source: string;
	mediaKind: string | null;
	status: string;
	stage: string | null;
	progress: number;
	etaMs: number | null;
	queueAhead: number | null;
	errorCode: string | null;
	retryable: boolean;
	durationMs: number | null;
	sizeBytes: number | null;
	language: string | null;
	noSpeech: boolean;
	warnings: string[];
	speakerCount: number | null;
	createdAt: string;
	completedAt: string | null;
}

export interface NiceScribeFileListResponse extends IDataObject {
	files: NiceScribeFile[];
	counts: {
		all: number;
		ready: number;
		processing: number;
		failed: number;
	};
	total: number;
	page: number;
	pageSize: number;
	pageCount: number;
}

export interface NiceScribeFolder extends IDataObject {
	id: string;
	name: string;
	fileCount: number;
}

export interface NiceScribeSearchResponse extends IDataObject {
	files: Array<{
		file: {
			id: string;
			name: string;
			durationMs: number | null;
			createdAt: string;
		};
		hits: Array<{
			segmentId: string;
			startMs: number;
			endMs: number;
			speakerName: string | null;
			snippet: {
				before: string;
				match: string;
				after: string;
			};
		}>;
		hitCount: number;
	}>;
	nextCursor: string | null;
}

export interface NiceScribeAiOutput extends IDataObject {
	id: string;
	kind: string;
	prompt: string;
	status: string;
	content: string;
	parts: number;
	model: string;
	transcriptRev: number;
	createdAt: string;
	error?: string;
}

export interface NiceScribeAiState extends IDataObject {
	transcriptRev: number;
	outputs: Record<string, NiceScribeAiOutput | undefined>;
	asks: NiceScribeAiOutput[];
	pending: NiceScribeAiOutput[];
	history: NiceScribeAiOutput[];
	usage: {
		monthUsed?: number;
		monthLimit?: number | null;
		dayUsed?: number;
		dayLimit?: number;
		resetsAt?: string;
		dayResetsAt?: string;
		used?: number;
		limit?: number;
	};
}

export interface NiceScribeUpload extends IDataObject {
	id: string;
	fileId: string;
	key: string;
	partSize: number;
	partCount: number;
	expiresAt: string;
	status: string;
}

export interface NiceScribeTranscriptionOptions {
	language: string | null;
	speakers: 'off' | 'auto' | number;
	translate: boolean;
	restore_audio: boolean;
}

export type NiceScribeExportFormat = 'json' | 'md' | 'txt' | 'srt' | 'vtt' | 'csv' | 'docx' | 'pdf';

export const EXPORT_CONTENT_TYPES: Record<NiceScribeExportFormat, string> = {
	json: 'application/json',
	md: 'text/markdown',
	txt: 'text/plain',
	srt: 'application/x-subrip',
	vtt: 'text/vtt',
	csv: 'text/csv',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	pdf: 'application/pdf',
};

export function buildExportFileName(fileId: string, format: NiceScribeExportFormat, name?: string): string {
	const rawBase = (name ?? '').trim() || `transcript-${fileId}`;
	const sanitized = rawBase
		.replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
		.replace(/^[. ]+|[. ]+$/g, '')
		.slice(0, 100);
	const base = sanitized || `transcript-${fileId}`;
	return `${base}.${format}`;
}

export function applyFolderQuery(qs: IDataObject, folderId?: string): void {
	if (!folderId) {
		return;
	}
	if (folderId === UNCATEGORIZED_FOLDER_VALUE) {
		qs.view = 'uncategorized';
		return;
	}
	qs.folder = folderId;
}

interface HttpErrorShape {
	statusCode?: number;
	httpCode?: string | number;
	message?: string;
	response?: {
		status?: number;
		headers?: Record<string, string | string[] | undefined>;
		body?: {
			error?: {
				code?: string;
				message?: string;
			};
		};
	};
}

function getHeader(
	headers: Record<string, string | string[] | undefined> | undefined,
	name: string,
): string | undefined {
	if (!headers) {
		return undefined;
	}
	const target = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === target) {
			return Array.isArray(value) ? value[0] : value;
		}
	}
	return undefined;
}

export function createFriendlyApiError(
	context: IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions,
	error: unknown,
	itemIndex?: number,
): NodeApiError {
	const err = (error ?? {}) as HttpErrorShape;
	const status = err.statusCode ?? err.response?.status ?? Number(err.httpCode);
	const apiCode = err.response?.body?.error?.code;
	const apiMessage = err.response?.body?.error?.message;
	const retryAfter = getHeader(err.response?.headers, 'retry-after');

	let message = apiMessage || err.message || 'NiceScribe API request failed';
	let description: string | undefined;

	if (status === 400 && apiCode === 'unsupported_link') {
		message = apiMessage || 'Unsupported media URL (400)';
		description =
			'Transcribe URL in NiceScribe for n8n only supports public YouTube links (youtube.com or youtu.be). For other media sources, download the file in an earlier step and use Transcribe File.';
	} else if (status === 400 && apiCode === 'file_too_large') {
		message = apiMessage || 'File exceeds NiceScribe upload limit (400)';
		description =
			'NiceScribe for n8n accepts audio uploads up to 100 MB and video uploads up to 500 MB.';
	} else if (status === 401) {
		message = 'NiceScribe authentication failed (401)';
		description =
			'Reconnect your NiceScribe OAuth2 credential in n8n, or check Account Settings → Connected apps in NiceScribe to verify the connection is still active.';
	} else if (status === 402 && apiCode === 'quota_exceeded') {
		message = apiMessage || 'NiceScribe monthly transcription quota exceeded (402)';
		description =
			'Remaining monthly hours and top-up balance are insufficient for this file. Upgrade or add a top-up pack in NiceScribe Account Settings.';
	} else if ((status === 402 || status === 422) && apiCode === 'too_long') {
		message = apiMessage || `Media duration exceeds your NiceScribe plan limit (${status})`;
		description =
			'The file or YouTube video exceeds the single-file duration cap for your current NiceScribe plan.';
	} else if (status === 403 && apiCode === 'insufficient_scope') {
		message = 'Missing required NiceScribe permission (403: insufficient_scope)';
		description =
			'Reconnect your NiceScribe OAuth2 credential in n8n and approve all requested permissions (including starting new transcriptions).';
	} else if (status === 403) {
		message = `NiceScribe access forbidden (403${apiCode ? `: ${apiCode}` : ''})`;
		description =
			apiMessage ||
			'Reconnect your NiceScribe OAuth2 credential in n8n and approve all requested permissions.';
	} else if (status === 404) {
		message = apiMessage || 'NiceScribe resource not found (404)';
		description = 'Verify that the file ID exists in the connected NiceScribe account.';
	} else if (status === 409 && apiCode === 'not_ready') {
		message = 'Transcript is not ready yet (409)';
		description = 'Wait until the file status is "ready" before fetching its transcript.';
	} else if (status === 409 && apiCode === 'transcription_in_progress') {
		message = apiMessage || 'Another transcription is already in progress from n8n (409)';
		description =
			'NiceScribe for n8n allows 1 active transcription or upload at a time per account. Wait until the active job finishes before submitting the next item.';
	} else if (status === 429) {
		const waitHint = retryAfter ? ` Retry after ${retryAfter} seconds.` : '';
		message = `NiceScribe rate limit exceeded (429).${waitHint}`;
		description =
			'NiceScribe for n8n allows up to 60 read requests per minute and 10 create requests per minute per account.';
	} else if (status === 503 && apiCode === 'app_disabled') {
		message = apiMessage || 'NiceScribe for n8n is temporarily disabled (503)';
		description = 'The NiceScribe for n8n integration is temporarily unavailable. Please try again later.';
	} else if (status === 503 && apiCode === 'app_create_disabled') {
		message = apiMessage || 'Starting new transcriptions from n8n is temporarily disabled (503)';
		description =
			'Creating new transcriptions from n8n is temporarily unavailable, while reading existing transcripts remains available.';
	}

	return new NodeApiError(context.getNode(), error as JsonObject, {
		message,
		description,
		httpCode: Number.isFinite(status) ? String(status) : undefined,
		itemIndex,
	});
}

export async function niceScribeApiRequest<T = IDataObject>(
	context: IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	qs: IDataObject = {},
	extraOptions: Partial<IHttpRequestOptions> = {},
	itemIndex?: number,
): Promise<T> {
	const options: IHttpRequestOptions = {
		method,
		url: `${API_BASE_URL}${endpoint}`,
		qs,
		json: true,
		...extraOptions,
	};

	try {
		return (await context.helpers.httpRequestWithAuthentication.call(
			context,
			CREDENTIAL_NAME,
			options,
		)) as T;
	} catch (error) {
		throw createFriendlyApiError(context, error, itemIndex);
	}
}

export async function getFoldersLoadOptions(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const baseOptions: INodePropertyOptions[] = [
		{
			name: 'All Folders',
			value: '',
		},
		{
			name: 'Uncategorized Only',
			value: UNCATEGORIZED_FOLDER_VALUE,
		},
	];

	const response = await niceScribeApiRequest<{ folders?: NiceScribeFolder[] }>(
		this,
		'GET',
		'/api/v1/folders',
	);
	const folders = Array.isArray(response.folders) ? response.folders : [];
	const folderOptions: INodePropertyOptions[] = folders
		.slice()
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((folder) => ({
			name: `${folder.name} (${folder.fileCount})`,
			value: folder.id,
		}));

	return [...baseOptions, ...folderOptions];
}

export async function getDestinationFoldersLoadOptions(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const baseOptions: INodePropertyOptions[] = [
		{
			name: 'No Folder (Uncategorized)',
			value: '',
		},
	];

	const response = await niceScribeApiRequest<{ folders?: NiceScribeFolder[] }>(
		this,
		'GET',
		'/api/v1/folders',
	);
	const folders = Array.isArray(response.folders) ? response.folders : [];
	const folderOptions: INodePropertyOptions[] = folders
		.slice()
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((folder) => ({
			name: `${folder.name} (${folder.fileCount})`,
			value: folder.id,
		}));

	return [...baseOptions, ...folderOptions];
}

export function buildTranscriptionOptions(input: {
	language?: string;
	speakers?: string | number;
	translate?: boolean;
	restoreAudio?: boolean;
}): NiceScribeTranscriptionOptions {
	const language = input.language?.trim() || null;
	let speakers: 'off' | 'auto' | number = 'off';
	if (input.speakers === 'auto') {
		speakers = 'auto';
	} else if (typeof input.speakers === 'number' && Number.isInteger(input.speakers)) {
		speakers = Math.min(8, Math.max(2, input.speakers));
	} else if (typeof input.speakers === 'string' && /^[2-8]$/.test(input.speakers)) {
		speakers = Number(input.speakers);
	}
	return {
		language,
		speakers,
		translate: Boolean(input.translate),
		restore_audio: Boolean(input.restoreAudio),
	};
}

/**
 * Uploads binary media to NiceScribe via multipart presigned R2 URLs.
 * Never sends NiceScribe Bearer credentials to R2, and aborts the upload on mid-flight failure.
 */
export async function uploadBinaryToNiceScribe(
	context: IExecuteFunctions,
	params: {
		buffer: Buffer;
		fileName: string;
		contentType: string;
		idempotencyKey?: string;
	},
	itemIndex: number,
): Promise<NiceScribeUpload> {
	if (params.buffer.byteLength < 1) {
		throw new NodeOperationError(context.getNode(), 'Binary file is empty', { itemIndex });
	}

	const headers: IDataObject = {};
	if (params.idempotencyKey) {
		headers['Idempotency-Key'] = params.idempotencyKey;
	}

	const created = await niceScribeApiRequest<{ upload: NiceScribeUpload }>(
		context,
		'POST',
		'/api/v1/uploads',
		{},
		{
			body: {
				name: params.fileName,
				size: params.buffer.byteLength,
				contentType: params.contentType,
				source: 'upload',
			},
			headers,
		},
		itemIndex,
	);

	const upload = created.upload;
	if (!upload?.id || !upload.partCount || !upload.partSize) {
		throw new NodeOperationError(context.getNode(), 'NiceScribe returned an invalid upload session', {
			itemIndex,
		});
	}

	try {
		for (let startPart = 1; startPart <= upload.partCount; startPart += SIGN_PARTS_BATCH_SIZE) {
			const endPart = Math.min(upload.partCount, startPart + SIGN_PARTS_BATCH_SIZE - 1);
			const partNumbers: number[] = [];
			for (let n = startPart; n <= endPart; n += 1) {
				partNumbers.push(n);
			}

			const signed = await niceScribeApiRequest<{
				parts?: Array<{ partNumber: number; url: string }>;
			}>(
				context,
				'POST',
				`/api/v1/uploads/${encodeURIComponent(upload.id)}/parts`,
				{},
				{
					body: { partNumbers },
				},
				itemIndex,
			);

			const parts = Array.isArray(signed.parts) ? signed.parts : [];
			if (parts.length !== partNumbers.length) {
				throw new NodeOperationError(
					context.getNode(),
					`Expected ${partNumbers.length} presigned upload URLs but received ${parts.length}`,
					{ itemIndex },
				);
			}

			for (const part of parts) {
				const offset = (part.partNumber - 1) * upload.partSize;
				const end = Math.min(offset + upload.partSize, params.buffer.byteLength);
				const chunk = params.buffer.subarray(offset, end);
				// Direct PUT to presigned R2 URL — deliberately uses httpRequest (never httpRequestWithAuthentication).
				await context.helpers.httpRequest({
					method: 'PUT',
					url: part.url,
					body: chunk,
					json: false,
				});
			}
		}

		const completed = await niceScribeApiRequest<{ upload: NiceScribeUpload }>(
			context,
			'POST',
			`/api/v1/uploads/${encodeURIComponent(upload.id)}/complete`,
			{},
			{
				body: {},
			},
			itemIndex,
		);
		return completed.upload ?? upload;
	} catch (error) {
		// Best-effort abort so failed uploads release quota & open upload slots immediately.
		try {
			await niceScribeApiRequest(
				context,
				'DELETE',
				`/api/v1/uploads/${encodeURIComponent(upload.id)}`,
				{},
				{},
				itemIndex,
			);
		} catch {
			// Ignore cleanup failures and propagate the original upload error.
		}
		if (error instanceof NodeOperationError) {
			throw new NodeOperationError(context.getNode(), error.message, {
				itemIndex,
				description: error.description ?? undefined,
			});
		}
		if (error instanceof NodeApiError) {
			throw new NodeApiError(context.getNode(), error as unknown as JsonObject, {
				message: error.message,
				description: error.description ?? undefined,
				httpCode: error.httpCode ?? undefined,
				itemIndex,
			});
		}
		throw createFriendlyApiError(context, error, itemIndex);
	}
}

export interface PollStaticState {
	seenIds?: string[];
	lastCompletedAt?: string;
}

export interface PollDiffResult {
	initialized: boolean;
	newFiles: NiceScribeFile[];
	nextSeenIds: string[];
	nextLastCompletedAt?: string;
}

function fileTimestamp(file: NiceScribeFile): string {
	return file.completedAt ?? file.createdAt;
}

/**
 * Computes newly completed files for the polling trigger while preventing duplicates.
 * - First run seeds state without emitting historical transcripts.
 * - Subsequent runs emit unseen files in oldest-first order and retain up to MAX_SEEN_IDS IDs.
 */
export function computePollDiff(
	fetchedFiles: NiceScribeFile[],
	state: PollStaticState,
	maxSeenIds = MAX_SEEN_IDS,
): PollDiffResult {
	const readyFiles = fetchedFiles.filter((file) => file.status === 'ready');
	const latestTimestamp = readyFiles.reduce<string | undefined>((latest, file) => {
		const ts = fileTimestamp(file);
		if (!latest || ts > latest) {
			return ts;
		}
		return latest;
	}, state.lastCompletedAt);

	if (!Array.isArray(state.seenIds)) {
		return {
			initialized: true,
			newFiles: [],
			nextSeenIds: readyFiles.map((file) => file.id).slice(0, maxSeenIds),
			nextLastCompletedAt: latestTimestamp,
		};
	}

	const seenSet = new Set(state.seenIds);
	const unseen = readyFiles.filter((file) => {
		if (seenSet.has(file.id)) {
			return false;
		}
		// If seenIds has already reached capacity, ignore historical files older than our watermark.
		if (state.seenIds && state.seenIds.length >= maxSeenIds && state.lastCompletedAt) {
			return fileTimestamp(file) >= state.lastCompletedAt;
		}
		return true;
	});

	// Deliver oldest-first so downstream workflows process transcripts in chronological order.
	const orderedNew = unseen.slice().sort((a, b) => {
		const byTime = fileTimestamp(a).localeCompare(fileTimestamp(b));
		return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
	});

	const mergedSeen: string[] = [];
	const dedupe = new Set<string>();
	for (const id of [...readyFiles.map((file) => file.id), ...state.seenIds]) {
		if (!dedupe.has(id)) {
			dedupe.add(id);
			mergedSeen.push(id);
			if (mergedSeen.length >= maxSeenIds) {
				break;
			}
		}
	}

	return {
		initialized: false,
		newFiles: orderedNew,
		nextSeenIds: mergedSeen,
		nextLastCompletedAt: latestTimestamp,
	};
}

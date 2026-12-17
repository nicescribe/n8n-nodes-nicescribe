import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INode,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { NiceScribeOAuth2Api } from '../credentials/NiceScribeOAuth2Api.credentials';
import {
	API_BASE_URL,
	applyFolderQuery,
	buildExportFileName,
	computePollDiff,
	CREDENTIAL_NAME,
	createFriendlyApiError,
	UNCATEGORIZED_FOLDER_VALUE,
	type NiceScribeFile,
} from '../nodes/NiceScribe/GenericFunctions';
import { NiceScribe } from '../nodes/NiceScribe/NiceScribe.node';
import { NiceScribeTrigger } from '../nodes/NiceScribe/NiceScribeTrigger.node';

const dummyNode: INode = {
	id: 'node-1',
	name: 'NiceScribe',
	type: '@nicescribe/n8n-nodes-nicescribe.niceScribe',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function makeFile(overrides: Partial<NiceScribeFile> = {}): NiceScribeFile {
	return {
		id: '019a0000-0000-7000-8000-000000000001',
		name: 'Customer Interview',
		folderId: null,
		source: 'upload',
		mediaKind: 'audio',
		status: 'ready',
		stage: 'done',
		progress: 100,
		etaMs: null,
		queueAhead: null,
		errorCode: null,
		retryable: false,
		durationMs: 120000,
		sizeBytes: 2048000,
		language: 'en',
		noSpeech: false,
		warnings: [],
		speakerCount: 2,
		createdAt: '2026-12-07T01:00:00.000Z',
		completedAt: '2026-12-07T01:02:00.000Z',
		...overrides,
	};
}

function createExecuteContext(
	params: Record<string, unknown>,
	requestMock: (cred: string, opts: IHttpRequestOptions) => Promise<unknown>,
	options: {
		continueOnFail?: boolean;
		inputCount?: number;
		binary?: Record<string, { meta: IBinaryData; buffer: Buffer }>;
		rawHttpRequest?: (opts: IHttpRequestOptions) => Promise<unknown>;
	} = {},
) {
	const items = Array.from({ length: options.inputCount ?? 1 }, () => ({ json: {} }));
	const prepareBinaryData = vi.fn(
		async (data: Buffer, fileName?: string, mimeType?: string): Promise<IBinaryData> => ({
			data: data.toString('base64'),
			mimeType: mimeType ?? 'application/octet-stream',
			fileName,
		}),
	);
	const rawHttpRequest = vi.fn(options.rawHttpRequest ?? (async () => ''));

	const ctx = {
		getInputData: () => items,
		getNode: () => dummyNode,
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		continueOnFail: () => Boolean(options.continueOnFail),
		helpers: {
			httpRequestWithAuthentication: vi.fn(requestMock),
			httpRequest: rawHttpRequest,
			prepareBinaryData,
			assertBinaryData: vi.fn((_index: number, prop: string) => {
				const entry = options.binary?.[prop];
				if (!entry) {
					throw new Error(`Missing binary property ${prop}`);
				}
				return entry.meta;
			}),
			getBinaryDataBuffer: vi.fn(async (_index: number, prop: string) => {
				const entry = options.binary?.[prop];
				if (!entry) {
					throw new Error(`Missing binary property ${prop}`);
				}
				return entry.buffer;
			}),
		},
	} as unknown as IExecuteFunctions;

	return { ctx, prepareBinaryData, rawHttpRequest };
}

function createPollContext(
	params: Record<string, unknown>,
	staticData: Record<string, unknown>,
	requestMock: (cred: string, opts: IHttpRequestOptions) => Promise<unknown>,
	mode: 'manual' | 'trigger' = 'trigger',
) {
	const ctx = {
		getNode: () => ({ ...dummyNode, type: '@nicescribe/n8n-nodes-nicescribe.niceScribeTrigger' }),
		getMode: () => mode,
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (name: string, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		helpers: {
			httpRequestWithAuthentication: vi.fn(requestMock),
			returnJsonArray: (arr: IDataObject[]) => arr.map((json) => ({ json })),
		},
	} as unknown as IPollFunctions;

	return { ctx };
}

describe('NiceScribeOAuth2Api credential', () => {
	it('configures a secretless PKCE OAuth 2.1 public client with all hidden fields', () => {
		const cred = new NiceScribeOAuth2Api();
		expect(cred.name).toBe(CREDENTIAL_NAME);
		expect(cred.extends).toEqual(['oAuth2Api']);
		expect(cred.displayName).toBe('NiceScribe OAuth2 API');
		expect(cred.documentationUrl).toBe('https://nicescribe.com/docs/n8n');

		const byName = Object.fromEntries(cred.properties.map((prop) => [prop.name, prop]));
		expect(Object.keys(byName)).toEqual([
			'grantType',
			'authUrl',
			'accessTokenUrl',
			'clientId',
			'clientSecret',
			'scope',
			'authQueryParameters',
			'authentication',
		]);
		for (const prop of cred.properties) {
			expect(prop.type).toBe('hidden');
		}
		expect(byName.grantType.default).toBe('pkce');
		expect(byName.authUrl.default).toBe('https://nicescribe.com/api/auth/oauth2/authorize');
		expect(byName.accessTokenUrl.default).toBe('https://nicescribe.com/api/auth/oauth2/token');
		expect(byName.clientId.default).toBe('nicescribe-n8n');
		expect(byName.clientSecret.default).toBe('');
		expect(byName.scope.default).toBe(
			'openid profile email offline_access transcripts:read transcripts:create',
		);
		expect(byName.authQueryParameters.default).toBe('resource=https://nicescribe.com/api/apps');
		expect(byName.authentication.default).toBe('body');
	});
});

describe('GenericFunctions helpers', () => {
	it('fixes the API base URL to https://nicescribe.com', () => {
		expect(API_BASE_URL).toBe('https://nicescribe.com');
	});

	it('builds safe export filenames and folder query params', () => {
		expect(buildExportFileName('abc', 'srt', 'Q4: Roadmap / Notes?')).toBe(
			'Q4_ Roadmap _ Notes_.srt',
		);
		const qs1: IDataObject = {};
		applyFolderQuery(qs1, UNCATEGORIZED_FOLDER_VALUE);
		expect(qs1).toEqual({ view: 'uncategorized' });

		const qs2: IDataObject = {};
		applyFolderQuery(qs2, 'folder-uuid-1');
		expect(qs2).toEqual({ folder: 'folder-uuid-1' });
	});

	it('formats OAuth and official-app API errors with actionable descriptions', () => {
		const { ctx } = createExecuteContext({}, async () => ({}));

		const err401 = createFriendlyApiError(ctx, { statusCode: 401 });
		expect(err401.message).toContain('401');
		expect(err401.description).toContain('Reconnect your NiceScribe OAuth2 credential');
		expect(err401.description).not.toMatch(/API token|personal access token/i);

		const errScope = createFriendlyApiError(ctx, {
			statusCode: 403,
			response: { status: 403, body: { error: { code: 'insufficient_scope' } } },
		});
		expect(errScope.message).toContain('insufficient_scope');
		expect(errScope.description).toContain('approve all requested permissions');

		const errBusy = createFriendlyApiError(ctx, {
			statusCode: 409,
			response: { status: 409, body: { error: { code: 'transcription_in_progress' } } },
		});
		expect(errBusy.message).toContain('409');
		expect(errBusy.description).toContain('1 active transcription or upload');

		const errLink = createFriendlyApiError(ctx, {
			statusCode: 422,
			response: { status: 422, body: { error: { code: 'unsupported_link', message: 'Choose a single, finished audio or video' } } },
		});
		expect(errLink.message).toContain('single, finished audio or video');
		expect(errLink.description).toContain('public HTTP(S) audio or video link');

		const errUnavailable = createFriendlyApiError(ctx, {
			statusCode: 422,
			response: { status: 422, body: { error: { code: 'link_unavailable' } } },
		});
		expect(errUnavailable.message).toContain('unavailable');
		expect(errUnavailable.description).toContain('Transcribe File');

		const errBlocked = createFriendlyApiError(ctx, {
			statusCode: 422,
			response: { status: 422, body: { error: { code: 'link_blocked' } } },
		});
		expect(errBlocked.message).toContain('login or age verification');
		expect(errBlocked.description).toContain('Transcribe File');

		const errTooLarge = createFriendlyApiError(ctx, {
			statusCode: 422,
			response: { status: 422, body: { error: { code: 'too_large' } } },
		});
		expect(errTooLarge.description).toContain('5 GiB');

		const errResolveFailed = createFriendlyApiError(ctx, {
			statusCode: 503,
			response: { status: 503, body: { error: { code: 'resolve_failed' } } },
		});
		expect(errResolveFailed.message).toContain('503');
		expect(errResolveFailed.description).toContain('Transcribe File');

		const errDisabled = createFriendlyApiError(ctx, {
			statusCode: 503,
			response: { status: 503, body: { error: { code: 'app_disabled' } } },
		});
		expect(errDisabled.message).toContain('temporarily disabled');

		const errCreateDisabled = createFriendlyApiError(ctx, {
			statusCode: 503,
			response: { status: 503, body: { error: { code: 'app_create_disabled' } } },
		});
		expect(errCreateDisabled.description).toContain('reading existing transcripts remains available');

		// Real n8n 2.x NodeApiError instance returned by httpRequestWithAuthentication:
		// `new NodeApiError(node, existingNodeApiError, opts)` returns the unmodified original unless unwrapped.
		const wrappedBusy = new NodeApiError(ctx.getNode(), {
			statusCode: 409,
			error: {
				code: 'transcription_in_progress',
				message: 'Another transcription is already in progress',
			},
		}, { httpCode: '409', message: 'Conflict' });
		wrappedBusy.context = {
			data: {
				error: {
					code: 'transcription_in_progress',
					message: 'Another transcription is already in progress',
				},
			},
		};
		const errN8n2Busy = createFriendlyApiError(ctx, wrappedBusy);
		expect(errN8n2Busy.message).toContain('already in progress');
		expect(errN8n2Busy.description).toContain('1 active transcription or upload');

		const wrappedLink = new NodeApiError(ctx.getNode(), {
			statusCode: 422,
			error: {
				code: 'unsupported_link',
				message: 'Private network links are not allowed',
			},
		}, { httpCode: '422', message: 'Unprocessable entity' });
		wrappedLink.context = {
			data: {
				error: {
					code: 'unsupported_link',
					message: 'Private network links are not allowed',
				},
			},
		};
		const errN8n2Link = createFriendlyApiError(ctx, wrappedLink);
		expect(errN8n2Link.message).toContain('Private network links are not allowed');
		expect(errN8n2Link.description).toContain('private or local network links are not supported');
	});

	it('seeds initial poll state without emitting backlog, then emits new files oldest-first', () => {
		const f1 = makeFile({ id: 'id-1', completedAt: '2026-12-07T01:00:00.000Z' });
		const f2 = makeFile({ id: 'id-2', completedAt: '2026-12-07T02:00:00.000Z' });
		const f3 = makeFile({ id: 'id-3', completedAt: '2026-12-07T03:00:00.000Z' });

		const init = computePollDiff([f1], {});
		expect(init.initialized).toBe(true);
		expect(init.newFiles).toEqual([]);
		expect(init.nextSeenIds).toEqual(['id-1']);

		const next = computePollDiff([f3, f2, f1], {
			seenIds: init.nextSeenIds,
			lastCompletedAt: init.nextLastCompletedAt,
		});
		expect(next.initialized).toBe(false);
		expect(next.newFiles.map((f) => f.id)).toEqual(['id-2', 'id-3']);
		expect(next.nextSeenIds).toEqual(['id-3', 'id-2', 'id-1']);

		const repeat = computePollDiff([f3, f2, f1], {
			seenIds: next.nextSeenIds,
			lastCompletedAt: next.nextLastCompletedAt,
		});
		expect(repeat.newFiles).toEqual([]);
	});

	it('caps seenIds to maxSeenIds and ignores older files after rollover', () => {
		const existing = Array.from({ length: 3 }, (_, idx) => `old-${idx}`);
		const veryOld = makeFile({ id: 'ancient', completedAt: '2026-12-01T00:00:00.000Z' });
		const brandNew = makeFile({ id: 'new-1', completedAt: '2026-12-07T05:00:00.000Z' });

		const diff = computePollDiff(
			[brandNew, veryOld],
			{ seenIds: existing, lastCompletedAt: '2026-12-07T04:00:00.000Z' },
			3,
		);
		expect(diff.newFiles.map((f) => f.id)).toEqual(['new-1']);
		expect(diff.nextSeenIds).toHaveLength(3);
	});
});

describe('NiceScribe action node', () => {
	const node = new NiceScribe();

	it('declares niceScribeOAuth2Api credentials and lists transcripts across pages with filters', async () => {
		expect(node.description.credentials).toEqual([{ name: CREDENTIAL_NAME, required: true }]);

		const calls: Array<{ cred: string; opts: IHttpRequestOptions }> = [];
		const { ctx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'getAll',
				returnAll: false,
				limit: 3,
				filters: {
					status: 'ready',
					folderId: UNCATEGORIZED_FOLDER_VALUE,
					sort: 'createdAt',
					dir: 'desc',
				},
			},
			async (cred, opts) => {
				calls.push({ cred, opts });
				if (opts.qs?.page === 1) {
					return {
						files: [makeFile({ id: 'f1' }), makeFile({ id: 'f2' })],
						page: 1,
						pageCount: 2,
						pageSize: 2,
						total: 4,
					};
				}
				return {
					files: [makeFile({ id: 'f3' }), makeFile({ id: 'f4' })],
					page: 2,
					pageCount: 2,
					pageSize: 2,
					total: 4,
				};
			},
		);

		const [result] = await node.execute.call(ctx);
		expect(result.map((item) => item.json.id)).toEqual(['f1', 'f2', 'f3']);
		expect(calls).toHaveLength(2);
		expect(calls[0].cred).toBe(CREDENTIAL_NAME);
		expect(calls[0].opts.url).toBe('https://nicescribe.com/api/v1/files');
		expect(calls[0].opts.qs).toEqual({
			page: 1,
			status: 'ready',
			sort: 'createdAt',
			dir: 'desc',
			view: 'uncategorized',
		});
	});

	it('gets transcript metadata and saved AI outputs', async () => {
		const file = makeFile({ id: 'file-42' });
		const { ctx: metaCtx } = createExecuteContext(
			{ resource: 'transcript', operation: 'getMetadata', fileId: 'file-42' },
			async () => ({ file }),
		);
		const [metaRes] = await node.execute.call(metaCtx);
		expect(metaRes[0].json).toEqual(file);

		const { ctx: aiCtx } = createExecuteContext(
			{ resource: 'aiSummary', operation: 'getSavedOutputs', fileId: 'file-42' },
			async () => ({
				transcriptRev: 1,
				outputs: { summary: { id: 'o1', kind: 'summary', content: 'TL;DR' } },
				asks: [],
				pending: [],
				history: [],
				usage: { used: 1, limit: 50 },
			}),
		);
		const [aiRes] = await node.execute.call(aiCtx);
		expect(aiRes[0].json).toMatchObject({
			fileId: 'file-42',
			outputs: { summary: { content: 'TL;DR' } },
		});
	});

	it('exports Markdown with optional binary attachment and PDF as binary', async () => {
		const { ctx: mdCtx, prepareBinaryData: mdBin } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'getContent',
				fileId: 'file-1',
				format: 'md',
				includeBinary: true,
				binaryPropertyName: 'transcriptFile',
				exportOptions: { timestamps: true, speakerNames: false },
			},
			async (_cred, opts) => {
				expect(opts.qs).toEqual({ format: 'md', timestamps: 'true', speakerNames: 'false' });
				expect(opts.json).toBe(false);
				return '# Title\n\n[0:00] Hello world';
			},
		);
		const [mdRes] = await node.execute.call(mdCtx);
		expect(mdRes[0].json).toEqual({
			fileId: 'file-1',
			format: 'md',
			content: '# Title\n\n[0:00] Hello world',
		});
		expect(mdRes[0].binary?.transcriptFile.mimeType).toBe('text/markdown');
		expect(mdBin).toHaveBeenCalledOnce();

		const { ctx: pdfCtx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'getContent',
				fileId: 'file-1',
				format: 'pdf',
				binaryPropertyName: 'data',
				exportOptions: {},
			},
			async (_cred, opts) => {
				expect(opts.encoding).toBe('arraybuffer');
				return Buffer.from('%PDF-1.4 mock');
			},
		);
		const [pdfRes] = await node.execute.call(pdfCtx);
		expect(pdfRes[0].json).toMatchObject({
			fileId: 'file-1',
			format: 'pdf',
			mimeType: 'application/pdf',
		});
		expect(pdfRes[0].binary?.data.mimeType).toBe('application/pdf');
	});

	it('searches transcripts with cursor pagination and lists folders', async () => {
		const { ctx: searchCtx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'search',
				query: 'roadmap',
				returnAll: true,
				additionalFields: {},
			},
			async (_cred, opts) => {
				if (!opts.qs?.cursor) {
					return {
						files: [{ file: { id: 'f1', name: 'Call 1', durationMs: 1000, createdAt: '2026-12-07T00:00:00Z' }, hits: [], hitCount: 1 }],
						nextCursor: '2026-12-07T00:00:00Z|f1',
					};
				}
				return {
					files: [{ file: { id: 'f2', name: 'Call 2', durationMs: 2000, createdAt: '2026-12-06T00:00:00Z' }, hits: [], hitCount: 2 }],
					nextCursor: null,
				};
			},
		);
		const [searchRes] = await node.execute.call(searchCtx);
		expect(searchRes).toHaveLength(2);
		expect((searchRes[1].json.file as IDataObject).id).toBe('f2');

		const { ctx: folderCtx } = createExecuteContext(
			{ resource: 'folder', operation: 'getAll' },
			async () => ({ folders: [{ id: 'fld-1', name: 'Podcasts', fileCount: 7 }] }),
		);
		const [folderRes] = await node.execute.call(folderCtx);
		expect(folderRes[0].json).toEqual({ id: 'fld-1', name: 'Podcasts', fileCount: 7 });
	});

	it('formats 429 rate-limit errors with Retry-After and supports continueOnFail', async () => {
		const rateLimitErr = {
			statusCode: 429,
			response: {
				status: 429,
				headers: { 'Retry-After': '42' },
				body: { error: { code: 'rate_limited', message: 'Too many requests' } },
			},
		};
		const { ctx } = createExecuteContext(
			{ resource: 'folder', operation: 'getAll' },
			async () => {
				throw rateLimitErr;
			},
			{ continueOnFail: true },
		);
		const [res] = await node.execute.call(ctx);
		expect(res[0].json.error).toContain('429');
		expect(res[0].json.error).toContain('42');
	});

	it('loads dynamic folder dropdown options sorted alphabetically', async () => {
		const loadCtx = {
			getNode: () => dummyNode,
			helpers: {
				httpRequestWithAuthentication: vi.fn(async (cred: string) => {
					expect(cred).toBe(CREDENTIAL_NAME);
					return {
						folders: [
							{ id: '2', name: 'Podcasts', fileCount: 4 },
							{ id: '1', name: 'Interviews', fileCount: 9 },
						],
					};
				}),
			},
		} as unknown as ILoadOptionsFunctions;

		const options = await node.methods.loadOptions.getFolders.call(loadCtx);
		expect(options).toEqual([
			{ name: 'All Folders', value: '' },
			{ name: 'Uncategorized Only', value: UNCATEGORIZED_FOLDER_VALUE },
			{ name: 'Interviews (9)', value: '1' },
			{ name: 'Podcasts (4)', value: '2' },
		]);

		const destOptions = await node.methods.loadOptions.getDestinationFolders.call(loadCtx);
		expect(destOptions).toEqual([
			{ name: 'No Folder (Uncategorized)', value: '' },
			{ name: 'Interviews (9)', value: '1' },
			{ name: 'Podcasts (4)', value: '2' },
		]);
	});

	it('submits a public media URL transcription with options and Idempotency-Key', async () => {
		const calls: IHttpRequestOptions[] = [];
		const queued = makeFile({ id: 'new-url-1', status: 'queued', source: 'link' });
		const { ctx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'transcribeUrl',
				mediaUrl: 'https://cdn.example.com/interview.mp3',
				transcriptionOptions: {
					name: 'Demo Talk',
					folderId: 'fld-9',
					idempotencyKey: 'wf-123',
					language: 'en',
					speakers: '3',
					translate: false,
					restoreAudio: true,
				},
			},
			async (cred, opts) => {
				expect(cred).toBe(CREDENTIAL_NAME);
				calls.push(opts);
				return { file: queued };
			},
		);

		const [res] = await node.execute.call(ctx);
		expect(res[0].json).toEqual(queued);
		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('POST');
		expect(calls[0].url).toBe('https://nicescribe.com/api/v1/files');
		expect(calls[0].headers).toEqual({ 'Idempotency-Key': 'wf-123' });
		expect(calls[0].body).toEqual({
			url: 'https://cdn.example.com/interview.mp3',
			name: 'Demo Talk',
			folderId: 'fld-9',
			options: {
				language: 'en',
				speakers: 3,
				translate: false,
				restore_audio: true,
			},
		});
	});

	it('rejects overly long Media URLs (> 2048 chars) before calling the API', async () => {
		const { ctx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'transcribeUrl',
				mediaUrl: `https://example.com/${'a'.repeat(2040)}.mp3`,
				transcriptionOptions: {},
			},
			async () => {
				throw new Error('should not call API');
			},
		);
		await expect(node.execute.call(ctx)).rejects.toThrow('at most 2,048 characters');
	});

	it('uploads a multi-part binary file to presigned R2 URLs without auth headers and starts transcription', async () => {
		const apiCalls: IHttpRequestOptions[] = [];
		const putChunks: Buffer[] = [];
		const payload = Buffer.from('0123456789ABCDEF');
		const queued = makeFile({ id: 'new-file-1', status: 'queued' });

		const { ctx, rawHttpRequest } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'transcribeFile',
				inputBinaryPropertyName: 'audio',
				transcriptionOptions: {
					folderId: 'fld-2',
					speakers: 'auto',
					idempotencyKey: 'up-1',
				},
			},
			async (cred, opts) => {
				expect(cred).toBe(CREDENTIAL_NAME);
				apiCalls.push(opts);
				if (opts.url.endsWith('/api/v1/uploads')) {
					return {
						upload: {
							id: 'upload-1',
							fileId: 'new-file-1',
							key: ['orig', 'u', 'new-file-1.mp3'].join('/'),
							partSize: 10,
							partCount: 2,
							expiresAt: '2026-12-09T00:00:00Z',
							status: 'initiated',
						},
					};
				}
				if (opts.url.endsWith('/api/v1/uploads/upload-1/parts')) {
					return {
						parts: [
							{ partNumber: 1, url: 'https://r2.example/part-1' },
							{ partNumber: 2, url: 'https://r2.example/part-2' },
						],
					};
				}
				if (opts.url.endsWith('/api/v1/uploads/upload-1/complete')) {
					return { upload: { id: 'upload-1', status: 'completed' } };
				}
				if (opts.url.endsWith('/api/v1/files')) {
					return { file: queued };
				}
				return {};
			},
			{
				binary: {
					audio: {
						meta: { data: '', mimeType: 'audio/mpeg', fileName: 'interview.mp3' },
						buffer: payload,
					},
				},
				rawHttpRequest: async (opts) => {
					expect(opts.method).toBe('PUT');
					expect(opts.headers).toBeUndefined();
					expect(opts.returnFullResponse).toBe(true);
					putChunks.push(opts.body as Buffer);
					const partNo = putChunks.length;
					return { headers: { etag: `"etag-${partNo}"` } };
				},
			},
		);

		const [res] = await node.execute.call(ctx);
		expect(res[0].json).toEqual(queued);
		expect(rawHttpRequest).toHaveBeenCalledTimes(2);
		expect(Buffer.concat(putChunks).toString()).toBe('0123456789ABCDEF');
		expect(apiCalls.map((c) => `${c.method} ${c.url.replace('https://nicescribe.com', '')}`)).toEqual([
			'POST /api/v1/uploads',
			'POST /api/v1/uploads/upload-1/parts',
			'POST /api/v1/uploads/upload-1/complete',
			'POST /api/v1/files',
		]);
		expect(apiCalls[2].body).toEqual({
			parts: [
				{ PartNumber: 1, ETag: '"etag-1"' },
				{ PartNumber: 2, ETag: '"etag-2"' },
			],
		});
		expect(apiCalls[3].body).toEqual({
			uploadId: 'upload-1',
			folderId: 'fld-2',
			options: {
				language: null,
				speakers: 'auto',
				translate: false,
				restore_audio: false,
			},
		});
	});

	it('aborts the upload via DELETE /api/v1/uploads/{id} when a part PUT fails and formats concurrency/disabled errors', async () => {
		const apiCalls: string[] = [];
		const { ctx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'transcribeFile',
				inputBinaryPropertyName: 'data',
				transcriptionOptions: {},
			},
			async (_cred, opts) => {
				apiCalls.push(`${opts.method} ${opts.url.replace('https://nicescribe.com', '')}`);
				if (opts.url.endsWith('/api/v1/uploads')) {
					return {
						upload: {
							id: 'upload-fail',
							fileId: 'f-fail',
							key: ['orig', 'u', 'f.mp3'].join('/'),
							partSize: 10,
							partCount: 1,
							expiresAt: '2026-12-09T00:00:00Z',
							status: 'initiated',
						},
					};
				}
				if (opts.url.endsWith('/parts')) {
					return { parts: [{ partNumber: 1, url: 'https://r2.example/part-1' }] };
				}
				return {};
			},
			{
				continueOnFail: true,
				binary: {
					data: {
						meta: { data: '', mimeType: 'audio/mpeg', fileName: 'clip.mp3' },
						buffer: Buffer.from('hello'),
					},
				},
				rawHttpRequest: async () => {
					throw new Error('R2 network reset');
				},
			},
		);

		const [res] = await node.execute.call(ctx);
		expect(res[0].json.error).toContain('R2 network reset');
		expect(apiCalls).toContain('DELETE /api/v1/uploads/upload-fail');

		const { ctx: busyCtx } = createExecuteContext(
			{
				resource: 'transcript',
				operation: 'transcribeUrl',
				mediaUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				transcriptionOptions: {},
			},
			async () => {
				throw {
					statusCode: 409,
					response: {
						status: 409,
						body: {
							error: {
								code: 'transcription_in_progress',
								message: 'Another transcription is already in progress in this app (1/1)',
							},
						},
					},
				};
			},
			{ continueOnFail: true },
		);
		const [busyRes] = await node.execute.call(busyCtx);
		expect(busyRes[0].json.error).toContain('in progress');
	});
});

describe('NiceScribeTrigger polling node', () => {
	const trigger = new NiceScribeTrigger();

	it('declares niceScribeOAuth2Api credentials and returns latest ready file in manual mode', async () => {
		expect(trigger.description.credentials).toEqual([{ name: CREDENTIAL_NAME, required: true }]);

		const latest = makeFile({ id: 'latest-1', name: 'Latest Demo' });
		const { ctx } = createPollContext(
			{
				event: 'transcriptReady',
				folderId: '',
				includeTranscript: 'md',
				includeAiSummary: true,
				transcriptOptions: { timestamps: true, speakerNames: true },
			},
			{},
			async (cred, opts) => {
				expect(cred).toBe(CREDENTIAL_NAME);
				if (opts.url.endsWith('/api/v1/files')) {
					return { files: [latest], page: 1, pageCount: 1, total: 1 };
				}
				if (opts.url.endsWith('/transcript')) {
					return '# Latest Demo\n\n[0:00] **Alice:** Hello';
				}
				if (opts.url.endsWith('/ai')) {
					return {
						transcriptRev: 1,
						outputs: { summary: { id: 'ai-1', kind: 'summary', content: 'Summary text' } },
						asks: [],
						pending: [],
						history: [],
						usage: { used: 1, limit: 50 },
					};
				}
				return {};
			},
			'manual',
		);

		const result = await trigger.poll.call(ctx);
		expect(result).not.toBeNull();
		expect(result![0]).toHaveLength(1);
		expect(result![0][0].json).toMatchObject({
			id: 'latest-1',
			transcriptFormat: 'md',
			transcript: '# Latest Demo\n\n[0:00] **Alice:** Hello',
			aiSummary: 'Summary text',
		});
	});

	it('seeds on first trigger poll and emits only new ready files on subsequent polls', async () => {
		const staticData: Record<string, unknown> = {};
		const f1 = makeFile({ id: 'f1', completedAt: '2026-12-07T01:00:00.000Z' });
		const f2 = makeFile({ id: 'f2', completedAt: '2026-12-07T02:00:00.000Z' });

		let filesNow = [f1];
		const { ctx } = createPollContext(
			{
				event: 'transcriptReady',
				folderId: 'folder-abc',
				includeTranscript: 'none',
				includeAiSummary: false,
			},
			staticData,
			async (cred, opts) => {
				expect(cred).toBe(CREDENTIAL_NAME);
				expect(opts.qs).toMatchObject({
					status: 'ready',
					sort: 'createdAt',
					dir: 'desc',
					folder: 'folder-abc',
				});
				return { files: filesNow, page: 1, pageCount: 1, total: filesNow.length };
			},
			'trigger',
		);

		expect(await trigger.poll.call(ctx)).toBeNull();
		expect(staticData.seenIds).toEqual(['f1']);

		filesNow = [f2, f1];
		const second = await trigger.poll.call(ctx);
		expect(second).not.toBeNull();
		expect(second![0].map((item) => item.json.id)).toEqual(['f2']);
		expect(staticData.seenIds).toEqual(['f2', 'f1']);

		expect(await trigger.poll.call(ctx)).toBeNull();
	});
});

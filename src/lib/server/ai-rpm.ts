import { jsonrepair } from 'jsonrepair';
import { buildRpmPrompt, type RpmPromptInput } from '$lib/ai-prompts';
import { readAiResponseJson } from '$lib/server/ai-http';

export type RpmGenerateInput = RpmPromptInput & {
	apiKey: string;
	model: string;
	baseUrl: string | null;
};

export { buildRpmPrompt };

export type RpmGenerated = {
	karakteristik: string;
	model: string;
	lintasDisiplinIlmu: string;
	kemitraanPembelajaran: string;
	lingkunganPembelajaran: string;
	pemanfaatanDigital: string;
	kegiatanAwal: string;
	memahami: string;
	mengaplikasi: string;
	merefleksi: string;
	penutup: string;
	asesmen: string[];
	tujuanPembelajaran: string[];
};

const REQUEST_TIMEOUT_MS = 300_000;

class RpmTimeoutError extends Error {
	constructor() {
		super(
			'Waktu permintaan AI habis. Model ini mungkin lambat — coba lagi, atau ganti model lain yang lebih cepat.'
		);
		this.name = 'RpmTimeoutError';
	}
}

export async function generateRpm(input: RpmGenerateInput): Promise<RpmGenerated> {
	const userPrompt = buildRpmPrompt(input, 'all');
	const isGeminiNative = resolveBaseUrl(input.baseUrl).includes(
		'generativelanguage.googleapis.com'
	);
	const nAsesmen = Math.max(input.tujuanPembelajaran?.length ?? 0, 1);
	const nTP = input.tujuanPembelajaran?.length ?? 0;
	const text = await requestAiText(
		input,
		userPrompt,
		isGeminiNative ? buildGeminiSchema(nAsesmen, nTP) : null
	);
	return parseGeneratedPayload(text, true, nAsesmen, nTP);
}

/** Gemini structured-output schema (manual REST call) — k1..k11 + asesmen + TP(ABCD). */
function buildGeminiSchema(nAsesmen: number, nTP: number): Record<string, unknown> {
	const properties: Record<string, { type: 'string' }> = {};
	const required: string[] = [];
	for (let i = 1; i <= 11; i++) {
		const k = `k${i}`;
		properties[k] = { type: 'string' };
		required.push(k);
	}
	for (let i = 0; i < nAsesmen; i++) {
		const k = `k${12 + i}`;
		properties[k] = { type: 'string' };
		required.push(k);
	}
	for (let i = 0; i < nTP; i++) {
		const k = `k${12 + nAsesmen + i}`;
		properties[k] = { type: 'string' };
		required.push(k);
	}
	return { type: 'object', properties, required };
}

async function requestAiText(
	input: RpmGenerateInput,
	userPrompt: string,
	responseSchema: Record<string, unknown> | null,
	maxTokens = 8192
): Promise<string> {
	const base = resolveBaseUrl(input.baseUrl);
	const isGeminiNative = base.includes('generativelanguage.googleapis.com');

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	let response: Response;
	try {
		if (isGeminiNative) {
			const endpoint = `${geminiBase(base)}/v1beta/models/${input.model}:generateContent`;
			response = await fetch(endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-goog-api-key': input.apiKey
				},
				signal: controller.signal,
				body: JSON.stringify({
					contents: [{ parts: [{ text: userPrompt }] }],
					generationConfig: {
						responseMimeType: 'application/json',
						...(responseSchema ? { responseSchema } : {}),
						maxOutputTokens: maxTokens
					}
				})
			});
		} else {
			const endpoint = `${base}/chat/completions`;
			console.log(
				`[ai-rpm] REQ ${endpoint.replace(/\/+$/, '')} model=${input.model} maxTokens=${maxTokens}`
			);
			// OpenAI-compatible providers generally only support
			// `response_format: {"type":"json_object"}` — NOT Gemini's `schema`. Send a
			// generous max_tokens too (RPM is long; small limits truncate the JSON and
			// only the earliest fields survive). If the provider rejects json_object
			// (400) or the gateway breaks on it (5xx), retry keeping max_tokens; last
			// resort drops every option for maximal compatibility.
			const doFetch = (opts: { json?: boolean; maxTokens?: boolean }) =>
				fetch(endpoint, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${input.apiKey}`
					},
					signal: controller.signal,
					body: JSON.stringify({
						model: input.model,
						messages: [{ role: 'user', content: userPrompt }],
						...(opts.json ? { response_format: { type: 'json_object' } } : {}),
						...(opts.maxTokens ? { max_tokens: 8192 } : {})
					})
				});
			const attempt = async (opts: { json?: boolean; maxTokens?: boolean }): Promise<Response> => {
				for (let i = 0; ; i++) {
					try {
						return await doFetch(opts);
					} catch (err) {
						if (i >= 1) throw err; // second consecutive failure surfaces
					}
				}
			};
			response = await attempt({ json: true, maxTokens: true });
			if (response.status === 400 || response.status >= 500) {
				response = await attempt({ json: false, maxTokens: true });
			}
			if (response.status === 400 || response.status >= 500) {
				response = await attempt({ json: false, maxTokens: false });
			}
		}
	} catch (err) {
		clearTimeout(timeout);
		if (err instanceof Error && err.name === 'AbortError') {
			throw new RpmTimeoutError();
		}
		const cause = (err as { cause?: { code?: string; message?: string } }).cause;
		const code = cause?.code ? ` (${cause.code})` : '';
		const detail = cause?.message || (err as Error).message;
		console.error('[ai-rpm] Network/connect failure', code, detail);
		throw new Error(
			`Gagal menghubungi layanan AI${code}: ${detail}. Periksa Base URL, koneksi internet, dan (bila memakai proxy lokal) pengaturan proxy Anda.`,
			{ cause: err }
		);
	}
	clearTimeout(timeout);

	if (!response.ok) {
		let detail = '';
		let rawHint = '';
		try {
			const body = (await readAiResponseJson(response)) as { error?: { message?: string } };
			detail = (body?.error?.message ?? '') as string;
			if (typeof body === 'object' && body !== null) {
				rawHint = JSON.stringify(body).slice(0, 800);
			}
		} catch {
			// body may not be JSON; ignore
		}
		console.error(
			`[ai-rpm] Provider error status=${response.status} "${response.statusText}" server=${response.headers.get(
				'server'
			)} cfRay=${response.headers.get('cf-ray')} detail=${detail || rawHint || '(no body)'}`
		);
		if (response.status === 400 || response.status === 403) {
			throw new Error(
				detail ||
					'Kunci API tidak valid atau kuota tidak mencukupi. Periksa kembali di halaman Pengaturan.'
			);
		}
		if (response.status === 429) {
			throw Object.assign(
				new Error(
					detail ||
						'Kuota API sedang habis atau terlalu banyak permintaan. Tunggu beberapa saat lalu coba lagi.'
				),
				{ status: 429 }
			);
		}
		if (response.status >= 500) {
			throw Object.assign(
				new Error(
					detail ||
						'Layanan AI gagal merespons (kesalahan server penyedia). Periksa model dan Base URL di halaman Pengaturan, atau coba model lain.'
				),
				{ status: response.status }
			);
		}
		throw Object.assign(
			new Error(detail || `Layanan AI merespons dengan status ${response.status}.`),
			{
				status: response.status
			}
		);
	}

	const data = await readAiResponseJson(response);

	let text: string;
	if (isGeminiNative) {
		const geminiData = data as {
			candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
		};
		text = geminiData.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
	} else {
		const chatData = data as {
			choices?: Array<{ message?: { content?: string } }>;
		};
		text = chatData.choices?.[0]?.message?.content ?? '';
	}

	if (!text.trim()) {
		throw new Error('AI tidak mengembalikan hasil apapun.');
	}

	return text;
}

function parseGeneratedPayload(
	text: string,
	requireComplete = true,
	nAsesmen = 3,
	nTP = 0
): RpmGenerated {
	const cleaned = text
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.trim()
		.replace(/^```(?:json)?/i, '')
		.replace(/```$/, '')
		.trim();

	let parsed: unknown;
	try {
		parsed = JSON.parse(cleaned);
	} catch {
		// Some models wrap JSON in prose or a fenced block, or return slightly
		// malformed JSON (unescaped newlines in strings, unquoted keys, trailing
		// commas, truncation). First extract the object region, then let
		// `jsonrepair` fix the leftover syntax errors before giving up.
		const braceStart = cleaned.indexOf('{');
		const braceEnd = cleaned.lastIndexOf('}');
		const object =
			braceStart >= 0 && braceEnd > braceStart ? cleaned.slice(braceStart, braceEnd + 1) : cleaned;
		try {
			parsed = JSON.parse(object);
		} catch {
			try {
				parsed = JSON.parse(jsonrepair(object));
			} catch {
				parsed = undefined;
			}
		}
		if (parsed === undefined) {
			console.error('[ai-rpm] AI response is not JSON, head:', cleaned.slice(0, 2000));
			throw new Error(
				'AI mengembalikan format yang tidak valid. Coba model yang mendukung JSON, atau coba lagi.'
			);
		}
	}

	const obj = (parsed ?? {}) as Record<string, unknown>;
	const dataWrapper = obj['data'] ?? obj['response'] ?? obj['result'];
	const first =
		typeof dataWrapper === 'object' && dataWrapper !== null
			? (dataWrapper as Record<string, unknown>)
			: obj;

	// Some models return arrays/objects instead of plain strings for the langkah
	// fields — flatten them into joined text instead of rejecting.
	const toText = (v: unknown): string => {
		if (typeof v === 'string') {
			const t = v.trim();
			// DeepSeek et al. often serialize steps as a STRING containing a JSON
			// array (e.g. "[\"Murid ...\", \"Murid ...\"]") — parse it back.
			if (t.startsWith('[') && t.endsWith(']')) {
				try {
					const arr = JSON.parse(t);
					if (Array.isArray(arr)) {
						const joined = toText(arr);
						if (joined) return joined;
					}
				} catch {
					// not a JSON array, treat as plain text
				}
			}
			return t;
		}
		if (Array.isArray(v)) {
			return v
				.map((x) => toText(x))
				.map((s) => s.trim())
				.filter(Boolean)
				.join('\n');
		}
		if (typeof v === 'object' && v !== null) {
			const leaves: string[] = [];
			const walk = (o: unknown) => {
				if (Array.isArray(o)) {
					o.forEach(walk);
				} else if (o && typeof o === 'object') {
					Object.values(o).forEach(walk);
				} else if (typeof o === 'string' && o.trim()) {
					leaves.push(o.trim());
				}
			};
			walk(v);
			return leaves.join('\n');
		}
		return '';
	};

	/**
	 * Universal key resolution. Models vary wildly:
	 * - some echo neutral keys (k1..k14),
	 * - some use semantic keys (model, kegiatanAwal, ...),
	 * - DeepSeek echoed the example's labels as keys ("karakteristik murid",
	 *   "model pembelajaran dan langkahnya", "asesmen for learning #1", ...).
	 * Normalize every key (lowercase, strip non-alphanumerics) and match against
	 * every known pattern so the field is found regardless of naming.
	 */
	const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
	const normalized = new Map<string, unknown>();
	for (const [k, v] of Object.entries(first)) normalized.set(normKey(k), v);

	const FIELDS: Array<{ name: string; patterns: string[]; cores: string[] }> = [
		{
			name: 'karakteristik',
			patterns: ['karakteristik', 'karakteristikmurid', 'karakteristikmurid1', 'karakter', 'k1'],
			cores: ['karakter']
		},
		{
			name: 'model',
			patterns: [
				'model',
				'modelpembelajaran',
				'modelpembelajarandanlangkahnya',
				'model pembelajaran dan langkahnya',
				'langkahnya',
				'k2'
			],
			cores: ['model', 'metode', 'strategi']
		},
		{
			name: 'lintasDisiplinIlmu',
			patterns: [
				'lintasdisiplinilmu',
				'lintasdisiplin',
				'lintas disiplin ilmu',
				'integrasilintasdisiplin',
				'k3'
			],
			cores: ['lintasdisiplin', 'lintas']
		},
		{
			name: 'kemitraanPembelajaran',
			patterns: ['kemitraanpembelajaran', 'kemitraan', 'mitrapembelajaran', 'k4'],
			cores: ['kemitraan', 'mitra']
		},
		{
			name: 'lingkunganPembelajaran',
			patterns: [
				'lingkunganpembelajaran',
				'lingkungan pembelajaran',
				'lingkunganbelajar',
				'lingkunganbelajardanbelajar',
				'k5'
			],
			cores: ['lingkungan']
		},
		{
			name: 'pemanfaatanDigital',
			patterns: ['pemanfaatandigital', 'pemanfaatan digital', 'digital', 'k6'],
			cores: ['digital', 'pemanfaatan']
		},
		{
			name: 'kegiatanAwal',
			patterns: ['kegiatanawal', 'kegiatan awal', 'langkahawal', 'kegiatanpembuka', 'k7'],
			cores: ['kegiatanawal']
		},
		{
			name: 'memahami',
			patterns: ['memahami', 'langkahmemahami', 'langkah memahami', 'k8'],
			cores: ['memahami']
		},
		{
			name: 'mengaplikasi',
			patterns: ['mengaplikasi', 'langkahmengaplikasi', 'langkah mengaplikasi', 'k9'],
			cores: ['mengaplikasi']
		},
		{
			name: 'merefleksi',
			patterns: ['merefleksi', 'langkahmerefleksi', 'langkah merefleksi', 'k10'],
			cores: ['merefleksi', 'refleksi']
		},
		{
			name: 'penutup',
			patterns: ['penutup', 'langkahpenutup', 'kegiatanakhir', 'k11'],
			cores: ['penutup']
		}
	];

	const getField = (name: string): string => {
		const def = FIELDS.find((f) => f.name === name);
		for (const p of def?.patterns ?? []) {
			const v = normalized.get(normKey(p));
			if (v !== undefined) {
				const t = toText(v);
				if (t) return t;
			}
		}
		// Fallback: substring match — catches Indonesian naming variants from
		// models/proxies (e.g. "strategiPembelajaran" for model, "kegiatan_awal",
		// "langkah_memahami", ...).
		for (const [nk, v] of normalized.entries()) {
			if (def?.cores.some((c) => nk.includes(c))) {
				const t = toText(v);
				if (t) return t;
			}
		}
		return '';
	};

	const getAsesmen = (): string[] => {
		const arr = first['asesmen'];
		if (Array.isArray(arr)) {
			const a = (arr as unknown[]).map((x) => toText(x)).filter(Boolean);
			if (a.length) return a;
		}
		// Kunci numerik k12..k(11+nAs) — hanya rentang asesmen, bukan TP.
		const numeric: string[] = [];
		for (let i = 0; i < nAsesmen; i++) {
			const v = normalized.get(`k${12 + i}`);
			if (v !== undefined) {
				const t = toText(v);
				if (t) numeric.push(t);
			}
		}
		if (numeric.length) return numeric;
		// Substring fallback utk model proxy yang menamai kunci asesmen bebas.
		const fromKeys: string[] = [];
		for (const [nk, v] of normalized.entries()) {
			if (nk.includes('asesmen')) {
				const t = toText(v);
				if (t) fromKeys.push(t);
			}
		}
		if (fromKeys.length) return fromKeys;
		const patterns = [
			[
				'asesmen',
				'asesmnforlearning1',
				'asesmenforlearning1',
				'asesmen1',
				'asesmen for learning #1',
				'k12'
			],
			['asesmenforlearning2', 'asesmen2', 'asesmen for learning 2', 'ASESMEN2', 'k13'],
			['asesmenforlearning3', 'asesmen3', 'asesmen for learning 3', 'ASESMEN3', 'k14']
		];
		const out: string[] = [];
		for (const list of patterns) {
			for (const p of list) {
				const v = normalized.get(normKey(p));
				if (v !== undefined) {
					const t = toText(v);
					if (t) {
						out.push(t);
						break;
					}
				}
			}
		}
		return out;
	};

	// Tujuan Pembelajaran rumusan ABCD: k(12+nAs)..k(11+nAs+nTP).
	const getTujuanPembelajaran = (): string[] => {
		const out: string[] = [];
		for (let i = 0; i < nTP; i++) {
			const v = normalized.get(`k${12 + nAsesmen + i}`);
			if (v !== undefined) {
				const t = toText(v);
				if (t) out.push(t);
			}
		}
		return out;
	};

	const asesmen = getAsesmen();
	const tujuan = getTujuanPembelajaran();
	const result: RpmGenerated = {
		karakteristik: getField('karakteristik'),
		model: getField('model'),
		lintasDisiplinIlmu: getField('lintasDisiplinIlmu'),
		kemitraanPembelajaran: getField('kemitraanPembelajaran'),
		lingkunganPembelajaran: getField('lingkunganPembelajaran'),
		pemanfaatanDigital: getField('pemanfaatanDigital'),
		kegiatanAwal: getField('kegiatanAwal'),
		memahami: getField('memahami'),
		mengaplikasi: getField('mengaplikasi'),
		merefleksi: getField('merefleksi'),
		penutup: getField('penutup'),
		asesmen,
		tujuanPembelajaran: tujuan
	};

	const missing: string[] = [];
	if (!result.model) missing.push('model');
	if (!result.kegiatanAwal) missing.push('kegiatan awal');
	if (!result.memahami && !result.mengaplikasi) missing.push('langkah memahami/mengaplikasi');
	if (missing.length) {
		console.error(
			'[ai-rpm] Partial chunk missing:',
			missing.join(', '),
			'- received keys:',
			Object.keys(first).join(', ')
		);
	}
	if (requireComplete && missing.length) {
		const receivedKeys = Object.keys(first).join(', ') || '(kosong)';
		console.error(
			'[ai-rpm] Missing field(s):',
			missing.join(', '),
			'- received keys:',
			receivedKeys,
			'- raw head:',
			cleaned.slice(0, 1500)
		);
		throw new Error(
			`AI mengembalikan respons yang tidak lengkap. Bagian yang kosong: ${missing.join(
				', '
			)}. Kunci yang diterima: ${receivedKeys}. Coba model/API yang mendukung format JSON sesuai petunjuk, atau coba lagi.`
		);
	}
	return result;
}

function resolveBaseUrl(baseUrl: string | null): string {
	const url = (baseUrl ?? '').trim();
	if (!url)
		throw new Error('Base URL API belum dikonfigurasi. Silakan atur di halaman Pengaturan.');
	return url.replace(/\/+$/, '');
}

/** Strip a trailing `/v1beta` so callers can safely append it (avoids 404 double path). */
function geminiBase(base: string): string {
	return base.replace(/\/v1beta$/, '');
}

import db from '$lib/server/db';
import {
	buildGenerateTpPrompt,
	resolveTeknikPenilaianId,
	type GenerateTpPromptInput,
	type TeknikPenilaianPromptOption
} from '$lib/ai-prompts';
import { parseJsonFromModelText, readAiResponseJson } from '$lib/server/ai-http';
import { tableAiSettings } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { isIP } from 'node:net';

export type AiSettings = {
	apiKey: string;
	model: string;
	baseUrl: string | null;
};

export type GeneratedTpItem = {
	deskripsi: string;
	teknikPenilaianId: number | null;
	teknikPenilaianLabel?: string | null;
};

export type GeneratedGroup = {
	lingkupMateri: string;
	deskripsi: string[];
	items: GeneratedTpItem[];
};

export const DEFAULT_AI_MODEL = 'gemini-3.6-flash';
const REQUEST_TIMEOUT_MS = 120_000;

/**
 * Read only the DB-stored AI settings (no env fallback). Used by /pengaturan to
 * show what the admin actually configured in the UI.
 */
export async function getStoredAiSettings(): Promise<AiSettings | null> {
	const row = await db.query.tableAiSettings.findFirst();
	if (!row?.apiKey) return null;
	return {
		apiKey: row.apiKey,
		model: row.model || DEFAULT_AI_MODEL,
		baseUrl: row.baseUrl || null
	};
}

export const ADMIN_TYPES = ['admin', 'kepala_sekolah'];

/**
 * Resolve the active AI settings. Only the admin-configured school-wide key is
 * used; every role shares it (no per-user keys anymore).
 */
export async function getAiSettings(_user?: {
	id: number;
	type: string;
}): Promise<AiSettings | null> {
	return getGlobalAiSettings();
}

async function getGlobalAiSettings(): Promise<AiSettings | null> {
	const row = await db.query.tableAiSettings.findFirst();
	if (row) {
		// A deliberately blank stored row is an admin revocation marker: it
		// disables the environment fallback until a key is saved again.
		if (!row.apiKey) return null;
		return {
			apiKey: row.apiKey,
			model: row.model || DEFAULT_AI_MODEL,
			baseUrl: row.baseUrl || null
		};
	}
	const envKey = process.env.GEMINI_API_KEY;
	if (envKey) {
		return {
			apiKey: envKey,
			model: DEFAULT_AI_MODEL,
			baseUrl: 'https://generativelanguage.googleapis.com'
		};
	}
	return null;
}

export async function saveAiSettings(apiKey: string, model: string, baseUrl?: string) {
	const now = new Date().toISOString();
	const existing = await db.query.tableAiSettings.findFirst({ columns: { id: true } });
	if (existing) {
		await db
			.update(tableAiSettings)
			.set({ apiKey, model, baseUrl: baseUrl ?? null, updatedAt: now })
			.where(eq(tableAiSettings.id, existing.id));
	} else {
		await db.insert(tableAiSettings).values({
			apiKey,
			model,
			baseUrl: baseUrl ?? null,
			createdAt: now
		});
	}
}

export async function clearAiSettings() {
	const existing = await db.query.tableAiSettings.findFirst({ columns: { id: true } });
	const now = new Date().toISOString();
	if (existing) {
		await db
			.update(tableAiSettings)
			.set({ apiKey: '', model: DEFAULT_AI_MODEL, baseUrl: null, updatedAt: now })
			.where(eq(tableAiSettings.id, existing.id));
	} else {
		await db.insert(tableAiSettings).values({
			apiKey: '',
			model: DEFAULT_AI_MODEL,
			baseUrl: null,
			createdAt: now,
			updatedAt: now
		});
	}
}

/** Mask a key for display, e.g. `AIza••••••••••••••••abcd`. */
export function maskApiKey(apiKey: string): string {
	const trimmed = apiKey.trim();
	if (trimmed.length <= 8) return '••••••••';
	return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

function normalizeGeneratedText(value: string): string {
	let text = value.trim().replace(/\s+/g, ' ');
	text = text.replace(/\.$/, '');
	text = text.slice(0, 100).trim();
	return text;
}

export function parseGeneratedTpPayload(
	text: string,
	teknikOptions: TeknikPenilaianPromptOption[] = []
): GeneratedGroup[] {
	let parsed: unknown;
	try {
		parsed = parseJsonFromModelText(text);
	} catch {
		throw new Error('AI mengembalikan format yang tidak valid.');
	}

	const teknikById = new Map(teknikOptions.map((opt) => [opt.id, opt]));
	const groups: GeneratedGroup[] = [];
	const root = (parsed ?? {}) as {
		lingkupMateri?: unknown;
		groups?: unknown;
		data?: unknown;
	};
	const rawGroups = Array.isArray(parsed)
		? parsed
		: Array.isArray(root.lingkupMateri)
			? root.lingkupMateri
			: Array.isArray(root.groups)
				? root.groups
				: Array.isArray(root.data)
					? root.data
					: null;
	if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
		throw new Error('AI tidak menghasilkan lingkup materi.');
	}

	for (const rawGroup of rawGroups) {
		if (!rawGroup || typeof rawGroup !== 'object') continue;
		const obj = rawGroup as {
			nama?: unknown;
			lingkupMateri?: unknown;
			materi?: unknown;
			tujuanPembelajaran?: unknown;
			deskripsi?: unknown;
			tp?: unknown;
			items?: unknown;
		};
		const lingkupMateri =
			(typeof obj.nama === 'string' && obj.nama.trim()) ||
			(typeof obj.lingkupMateri === 'string' && obj.lingkupMateri.trim()) ||
			(typeof obj.materi === 'string' && obj.materi.trim()) ||
			'';
		if (!lingkupMateri) continue;

		const rawTps = Array.isArray(obj.items)
			? obj.items
			: Array.isArray(obj.tujuanPembelajaran)
				? obj.tujuanPembelajaran
				: Array.isArray(obj.deskripsi)
					? obj.deskripsi
					: Array.isArray(obj.tp)
						? obj.tp
						: [];
		const items: GeneratedTpItem[] = [];
		for (const entry of rawTps) {
			if (typeof entry === 'string') {
				const clean = normalizeGeneratedText(entry);
				if (clean) {
					items.push({ deskripsi: clean, teknikPenilaianId: null, teknikPenilaianLabel: null });
				}
				continue;
			}
			if (entry && typeof entry === 'object') {
				const itemObj = entry as Record<string, unknown>;
				const rawText = itemObj.deskripsi ?? itemObj.tujuan ?? itemObj.nama ?? itemObj.text;
				const clean = typeof rawText === 'string' ? normalizeGeneratedText(rawText) : '';
				if (!clean) continue;
				const rawTeknik =
					itemObj.teknikPenilaianId ??
					itemObj.teknikPenilaian ??
					itemObj.teknik_penilaian ??
					itemObj.teknik ??
					itemObj.singkatan;
				const resolvedId = resolveTeknikPenilaianId(
					typeof rawTeknik === 'string' || typeof rawTeknik === 'number' ? rawTeknik : null,
					teknikOptions
				);
				const matchedOpt = resolvedId != null ? teknikById.get(resolvedId) : undefined;
				items.push({
					deskripsi: clean,
					teknikPenilaianId: resolvedId,
					teknikPenilaianLabel: matchedOpt ? `${matchedOpt.nama} (${matchedOpt.singkatan})` : null
				});
			}
		}
		if (items.length === 0) continue;

		groups.push({
			lingkupMateri,
			deskripsi: items.map((item) => item.deskripsi),
			items
		});
	}

	if (groups.length === 0) {
		throw new Error('AI tidak menghasilkan tujuan pembelajaran yang valid.');
	}
	return groups;
}

/** Delays between automatic retries when the provider responds with 429. */
const RETRY_DELAYS_MS = [8_000, 16_000, 30_000];

function sleep(ms: number) {
	return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * Run `task`, retrying up to 3 times (with backoff) when the provider signals
 * rate limiting (HTTP 429). Intended to run inside an `enqueueAi` lane so the
 * backoff also holds the lane's spacing for other waiters.
 */
export async function withAi429Retry<T>(task: () => Promise<T>): Promise<T> {
	let lastErr: unknown;
	for (let attempt = 0; ; attempt++) {
		try {
			return await task();
		} catch (err) {
			lastErr = err;
			if ((err as { status?: number }).status !== 429 || attempt >= RETRY_DELAYS_MS.length) break;
			await sleep(RETRY_DELAYS_MS[attempt]);
		}
	}
	throw lastErr;
}

export type GenerateTujuanPembelajaranInput = GenerateTpPromptInput & {
	apiKey: string;
	model: string;
	baseUrl: string | null;
};

export async function generateTujuanPembelajaran(
	input: GenerateTujuanPembelajaranInput
): Promise<GeneratedGroup[]> {
	const { apiKey, model, baseUrl } = input;
	const userPrompt = buildGenerateTpPrompt(input);

	const hasTeknikOptions = (input.teknikPenilaianOptions?.length ?? 0) > 0;
	const responseSchema = {
		type: 'object',
		properties: {
			lingkupMateri: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						nama: { type: 'string' },
						tujuanPembelajaran: {
							type: 'array',
							items: hasTeknikOptions
								? {
										type: 'object',
										properties: {
											deskripsi: { type: 'string' },
											teknikPenilaian: { type: 'string' }
										},
										required: ['deskripsi', 'teknikPenilaian']
									}
								: { type: 'string' }
						}
					},
					required: ['nama', 'tujuanPembelajaran']
				}
			}
		},
		required: ['lingkupMateri']
	} as const;

	const base = resolveBaseUrl(baseUrl);
	const isGeminiNative = base.includes('generativelanguage.googleapis.com');

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	let response: Response;
	try {
		if (isGeminiNative) {
			const endpoint = `${base}/v1beta/models/${model}:generateContent`;
			response = await fetch(endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-goog-api-key': apiKey
				},
				signal: controller.signal,
				body: JSON.stringify({
					contents: [{ parts: [{ text: userPrompt }] }],
					generationConfig: {
						responseMimeType: 'application/json',
						responseSchema
					}
				})
			});
		} else {
			const endpoint = `${base}/chat/completions`;
			const doFetch = (useJsonObject: boolean) =>
				fetch(endpoint, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`
					},
					signal: controller.signal,
					body: JSON.stringify({
						model,
						messages: [{ role: 'user', content: userPrompt }],
						...(useJsonObject ? { response_format: { type: 'json_object' } } : {})
					})
				});

			response = await doFetch(true);
			if (response.status === 400 || response.status >= 500) {
				response = await doFetch(false);
			}
		}
	} catch (err) {
		clearTimeout(timeout);
		if (err instanceof Error && err.name === 'AbortError') {
			throw new Error(
				'Waktu permintaan AI habis. Coba lagi dengan lingkup materi yang lebih kecil.',
				{ cause: err }
			);
		}
		throw new Error(`Gagal menghubungi layanan AI: ${(err as Error).message}`, { cause: err });
	}
	clearTimeout(timeout);

	if (!response.ok) {
		let detail = '';
		try {
			const body = (await readAiResponseJson(response)) as {
				error?: { message?: string } | string;
				message?: string;
			};
			detail =
				typeof body?.error === 'string'
					? body.error
					: (body?.error?.message ?? body?.message ?? '');
		} catch {
			// ignore body parse errors
		}
		if (response.status === 401 || response.status === 403) {
			throw new Error(
				detail ||
					'Kunci API tidak valid atau kuota tidak mencukupi. Periksa kembali di halaman Pengaturan.'
			);
		}
		if (response.status === 400) {
			throw new Error(
				detail ||
					'Permintaan AI ditolak oleh penyedia. Periksa nama model dan Base URL di Pengaturan.'
			);
		}
		if (response.status === 429) {
			throw Object.assign(
				new Error(
					detail ||
						'Kuota API sedang habis atau terlalu banyak permintaan. Coba lagi beberapa saat.'
				),
				{ status: 429 }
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
			choices?: Array<{ message?: { content?: string | null; reasoning?: string | null } }>;
		};
		const msg = chatData.choices?.[0]?.message;
		text = (msg?.content ?? '').trim() || (msg?.reasoning ?? '');
	}

	if (!text.trim()) {
		throw new Error('AI tidak mengembalikan hasil apapun.');
	}

	return parseGeneratedTpPayload(text, input.teknikPenilaianOptions ?? []);
}

export function resolveBaseUrl(baseUrl: string | null): string {
	const url = (baseUrl ?? '').trim();
	if (!url)
		throw new Error('Base URL API belum dikonfigurasi. Silakan atur di halaman Pengaturan.');

	// Validate scheme — only https allowed (http only for localhost in dev)
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error('Base URL tidak valid.');
	}

	const hostname = parsed.hostname;
	// Block raw IP addresses (prevents SSRF to internal IPs like 127.0.0.1, 169.254.169.254)
	if (isIP(hostname) !== 0) {
		throw new Error('Base URL tidak boleh menggunakan alamat IP — gunakan nama host.');
	}

	// Block localhost in production
	if (hostname === 'localhost' || hostname === '127.0.0.1') {
		throw new Error('Base URL localhost tidak diizinkan.');
	}

	// Require HTTPS
	if (parsed.protocol !== 'https:') {
		throw new Error('Base URL harus menggunakan protokol HTTPS.');
	}

	return url.replace(/\/+$/, '');
}

import { formatFaseLabel, formatJurusanLabel } from '$lib/ai-prompts';
import { isSmkJenjang } from '$lib/rapor-kelompok';
import { resolveBaseUrl, withAi429Retry, type AiSettings } from '$lib/server/ai';
import { parseJsonFromModelText, readAiResponseJson } from '$lib/server/ai-http';
import { AiQueueBusyError, enqueueAi } from '$lib/server/ai-queue';
import db from '$lib/server/db';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { tableJurusan, tableKelas, tableSekolah } from '$lib/server/db/schema';
import { resolveJenjangLabel } from '$lib/statics';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { and, asc, eq } from 'drizzle-orm';

const DEFAULT_TIMEOUT_MS = 45_000;

export type RequestAiJsonOptions<T> = {
	settings: AiSettings;
	prompt: string;
	responseSchema?: Record<string, unknown>;
	timeoutMs?: number;
	parse: (parsedJson: unknown) => T;
};

/**
 * Call the configured AI provider (Gemini native or OpenAI-compatible) inside
 * the per-key rate-limit queue with 429 retry and JSON repair.
 */
export async function requestAiJson<T>(options: RequestAiJsonOptions<T>): Promise<T> {
	const { settings, prompt, responseSchema, timeoutMs = DEFAULT_TIMEOUT_MS, parse } = options;

	return enqueueAi(settings.apiKey, () =>
		withAi429Retry(async () => {
			const base = resolveBaseUrl(settings.baseUrl);
			const isGeminiNative = base.includes('generativelanguage.googleapis.com');

			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), timeoutMs);
			let response: Response;
			try {
				if (isGeminiNative) {
					const endpoint = `${base}/v1beta/models/${settings.model}:generateContent`;
					response = await fetch(endpoint, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							'x-goog-api-key': settings.apiKey
						},
						signal: controller.signal,
						body: JSON.stringify({
							contents: [{ parts: [{ text: prompt }] }],
							generationConfig: {
								responseMimeType: 'application/json',
								...(responseSchema ? { responseSchema } : {})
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
								Authorization: `Bearer ${settings.apiKey}`
							},
							signal: controller.signal,
							body: JSON.stringify({
								model: settings.model,
								messages: [{ role: 'user', content: prompt }],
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
					throw Object.assign(
						new Error(
							'Waktu permintaan AI habis. Coba ulangi atau kurangi jumlah data yang diproses sekaligus.'
						),
						{ status: 504, cause: err }
					);
				}
				throw Object.assign(new Error(`Gagal menghubungi layanan AI: ${(err as Error).message}`), {
					status: 502,
					cause: err
				});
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
					// Ignore non-JSON error bodies.
				}
				if (response.status === 401 || response.status === 403) {
					throw Object.assign(
						new Error(
							detail ||
								'Kunci API AI tidak valid atau tidak memiliki izin. Periksa kembali di menu Pengaturan.'
						),
						{ status: 502 }
					);
				}
				if (response.status === 400) {
					throw Object.assign(
						new Error(
							detail ||
								'Permintaan ditolak oleh penyedia AI. Periksa nama model dan Base URL di Pengaturan.'
						),
						{ status: 502 }
					);
				}
				if (response.status === 429) {
					throw Object.assign(
						new Error(
							detail || 'Kuota AI sedang penuh atau terlalu banyak permintaan. Coba lagi sebentar.'
						),
						{ status: 429 }
					);
				}
				throw Object.assign(
					new Error(detail || `Layanan AI merespons dengan status ${response.status}.`),
					{ status: response.status >= 500 ? 502 : response.status }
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
				throw new Error('Layanan AI tidak mengembalikan teks apapun. Coba jalankan ulang.');
			}

			let parsedJson: unknown;
			try {
				parsedJson = parseJsonFromModelText(text);
			} catch (err) {
				throw new Error('Format balasan AI tidak dapat dibaca. Coba jalankan ulang.', {
					cause: err
				});
			}

			return parse(parsedJson);
		})
	);
}

export function formatAiApiError(err: unknown): { status: number; message: string } {
	if (err instanceof AiQueueBusyError) {
		return {
			status: 429,
			message: 'Antrean AI sedang padat. Tunggu beberapa detik lalu coba lagi.'
		};
	}
	const statusRaw = (err as { status?: number } | null)?.status;
	const status =
		typeof statusRaw === 'number' && statusRaw >= 400 && statusRaw <= 599 ? statusRaw : 502;
	const message =
		err instanceof Error && err.message.trim()
			? err.message.replace(/\u2014/g, ', ').trim()
			: 'Terjadi kesalahan saat memproses permintaan AI.';
	return { status, message };
}

export type SekolahKelasAiContext = {
	jenjangLabel: string;
	isSmk: boolean;
	kelasLabel: string | null;
	tingkatLabel: string | null;
	fase: string | null;
	jurusanKode: string | null;
	jurusanNama: string | null;
	jurusanLabel: string | null;
	jurusanList: string[];
};

export async function resolveSekolahKelasContext(
	sekolahId: number,
	kelasId?: number | null
): Promise<SekolahKelasAiContext> {
	await ensureJurusanSchema().catch(() => {});

	const [sekolahRow, jurusanRows, kelasRow] = await Promise.all([
		db.query.tableSekolah.findFirst({
			columns: { jenjangPendidikan: true, jenjangVariant: true },
			where: eq(tableSekolah.id, sekolahId)
		}),
		db.query.tableJurusan
			.findMany({
				columns: { kode: true, nama: true },
				where: eq(tableJurusan.sekolahId, sekolahId),
				orderBy: asc(tableJurusan.kode)
			})
			.catch(() => []),
		kelasId
			? db.query.tableKelas.findFirst({
					columns: { id: true, nama: true, fase: true },
					where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
				})
			: Promise.resolve(null)
	]);

	const jenjangLabel =
		resolveJenjangLabel(sekolahRow?.jenjangPendidikan, sekolahRow?.jenjangVariant) || 'SMK';
	const isSmk = isSmkJenjang(sekolahRow?.jenjangPendidikan, sekolahRow?.jenjangVariant);

	const jurusanMap = new Map<string, string>();
	for (const [k, v] of Object.entries(DEFAULT_SMK_JURUSAN_MAP)) {
		jurusanMap.set(normalizeKodeJurusan(k), v);
	}
	for (const j of jurusanRows) {
		const norm = normalizeKodeJurusan(j.kode);
		if (norm && j.nama.trim()) jurusanMap.set(norm, j.nama.trim());
	}

	const jurusanList = jurusanRows.map((j) => formatJurusanLabel(j.kode, j.nama)).filter(Boolean);

	let kelasLabel: string | null = null;
	let tingkatLabel: string | null = null;
	let fase: string | null = null;
	let jurusanKode: string | null = null;
	let jurusanNama: string | null = null;

	if (kelasRow) {
		kelasLabel = kelasRow.nama;
		fase = kelasRow.fase ? formatFaseLabel(kelasRow.fase) : null;
		const parsed = parseKelasKelompok(kelasRow.nama);
		tingkatLabel = parsed.tingkatLabel || null;
		if (isSmk && parsed.jurusan) {
			jurusanKode = normalizeKodeJurusan(parsed.jurusan);
			jurusanNama = jurusanMap.get(jurusanKode) ?? null;
		}
	}

	const jurusanLabel = formatJurusanLabel(jurusanKode, jurusanNama) || null;

	return {
		jenjangLabel,
		isSmk,
		kelasLabel,
		tingkatLabel,
		fase,
		jurusanKode,
		jurusanNama,
		jurusanLabel,
		jurusanList
	};
}

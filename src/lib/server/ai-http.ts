import { jsonrepair } from 'jsonrepair';

const MAX_AI_RESPONSE_BYTES = 4 * 1024 * 1024;

/**
 * Parse body HTTP dari penyedia AI OpenAI-compatible maupun Gemini.
 * Menangani gateway seperti Codzy yang menambahkan `\n\ndata: [DONE]` di akhir
 * body JSON non-stream, maupun penyedia yang memaksa respons format SSE (`data: {...}`).
 */
export function parseAiHttpBody(rawText: string): unknown {
	const trimmed = rawText.trim();
	if (!trimmed) {
		throw new Error('Layanan AI mengembalikan respons kosong.');
	}

	const withoutTrailingDone = trimmed.replace(/(?:\r?\n)*data:\s*\[DONE\][\s\S]*$/i, '').trim();
	try {
		return JSON.parse(withoutTrailingDone);
	} catch {
		// Lanjut cek format SSE baris demi baris di bawah.
	}

	const lines = trimmed.split(/\r?\n/);
	const dataPayloads: string[] = [];
	for (const line of lines) {
		const t = line.trim();
		if (!t || t.startsWith(':')) continue;
		if (/^data:\s*/i.test(t)) {
			const payload = t.replace(/^data:\s*/i, '').trim();
			if (payload && payload !== '[DONE]') {
				dataPayloads.push(payload);
			}
		}
	}

	if (dataPayloads.length > 0) {
		let combinedDelta = '';
		let finishReason: string | undefined;
		let message: unknown;
		let lastFullObject: Record<string, unknown> | null = null;
		for (const item of dataPayloads) {
			try {
				const parsed = JSON.parse(item) as Record<string, unknown>;
				lastFullObject = parsed;
				const choices = parsed.choices as
					| Array<{
							finish_reason?: string | null;
							delta?: { content?: string | null };
							message?: { content?: string | null };
					  }>
					| undefined;
				const choice = choices?.[0];
				if (choice?.finish_reason) finishReason = choice.finish_reason;
				if (choice?.message?.content) message = choice.message;
				const deltaText = choice?.delta?.content;
				if (typeof deltaText === 'string') {
					combinedDelta += deltaText;
				}
			} catch {
				// Abaikan potongan baris yang bukan JSON utuh.
			}
		}

		if (combinedDelta || message) {
			return {
				...(lastFullObject ?? {}),
				choices: [
					{
						index: 0,
						finish_reason: finishReason,
						message: combinedDelta ? { role: 'assistant', content: combinedDelta } : message
					}
				]
			};
		}
		if (lastFullObject) {
			return lastFullObject;
		}
	}

	const braceStart = withoutTrailingDone.indexOf('{');
	const braceEnd = withoutTrailingDone.lastIndexOf('}');
	if (braceStart >= 0 && braceEnd > braceStart) {
		return JSON.parse(withoutTrailingDone.slice(braceStart, braceEnd + 1));
	}

	throw new Error('Gagal membaca respons AI.');
}

export async function readAiResponseJson(response: Response): Promise<unknown> {
	const contentLength = Number(response.headers.get('content-length'));
	if (Number.isFinite(contentLength) && contentLength > MAX_AI_RESPONSE_BYTES) {
		await response.body?.cancel().catch(() => {});
		throw new Error('Respons layanan AI melebihi batas ukuran.');
	}

	const reader = response.body?.getReader();
	if (!reader) return parseAiHttpBody('');

	const decoder = new TextDecoder();
	let rawText = '';
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			if (totalBytes > MAX_AI_RESPONSE_BYTES) {
				throw new Error('Respons layanan AI melebihi batas ukuran.');
			}
			rawText += decoder.decode(value, { stream: true });
			// Some proxies keep the connection open after the final event.
			if (/(?:^|\n)data:[ \t]*\[DONE\]\s*$/i.test(rawText.slice(-100))) {
				void reader.cancel().catch(() => {});
				break;
			}
		}
		rawText += decoder.decode();
	} catch (error) {
		await reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}

	return parseAiHttpBody(rawText);
}

/**
 * Ekstrak objek/array JSON dari teks keluaran model (menghapus blok `<think>`,
 * markdown code fence, teks pengantar/penutup, serta memperbaiki koma gantung via jsonrepair).
 */
export function parseJsonFromModelText(text: string): unknown {
	let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

	const fencedMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fencedMatch?.[1]) {
		cleaned = fencedMatch[1].trim();
	} else {
		cleaned = cleaned
			.replace(/^```(?:json)?/i, '')
			.replace(/```$/i, '')
			.trim();
	}

	try {
		return JSON.parse(cleaned);
	} catch {
		// Ekstrak rentang objek/array JSON terluar lalu perbaiki bila ada sintaks minor.
	}

	const firstBrace = cleaned.indexOf('{');
	const firstBracket = cleaned.indexOf('[');
	let start = -1;
	let end = -1;

	if (firstBrace >= 0 && (firstBracket < 0 || firstBrace < firstBracket)) {
		start = firstBrace;
		end = cleaned.lastIndexOf('}');
	} else if (firstBracket >= 0) {
		start = firstBracket;
		end = cleaned.lastIndexOf(']');
	}

	const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
	try {
		return JSON.parse(candidate);
	} catch {
		return JSON.parse(jsonrepair(candidate));
	}
}

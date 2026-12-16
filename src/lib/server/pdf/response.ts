import { contentDispositionForFilename } from '$lib/server/http';

// A combined PDF can exceed the size of a buffered function response.
// Send bounded chunks, preserving the original bytes and the browser's PDF viewer.
export function pdfResponse(
	bytes: Uint8Array,
	filename: string,
	disposition: 'inline' | 'attachment' = 'inline'
) {
	let offset = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (offset === bytes.length) return controller.close();
			const end = Math.min(offset + 64 * 1024, bytes.length);
			controller.enqueue(bytes.subarray(offset, end));
			offset = end;
		}
	});
	return new Response(body, {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': contentDispositionForFilename(filename, disposition),
			'Cache-Control': 'private, no-store'
		}
	});
}

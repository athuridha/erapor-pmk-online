export function parseForwardedHeader(value: string | null): Record<string, string> | null {
	if (!value) return null;
	const entries = value.split(',').map((entry) => entry.trim());
	for (const entry of entries) {
		const params = entry.split(';').map((param) => param.trim());
		const result: Record<string, string> = {};
		for (const param of params) {
			const [key, rawValue] = param.split('=');
			if (!key || !rawValue) continue;
			const normalizedKey = key.toLowerCase();
			const strippedValue = rawValue.replace(/^"|"$/g, '');
			result[normalizedKey] = strippedValue;
		}
		if (Object.keys(result).length > 0) {
			return result;
		}
	}
	return null;
}

export function resolveRequestProtocol(request: Request, url: URL): string {
	const xForwardedProto = request.headers.get('x-forwarded-proto');
	if (xForwardedProto) {
		const proto = xForwardedProto.split(',')[0]?.trim().toLowerCase();
		if (proto) return proto;
	}

	const forwarded = parseForwardedHeader(request.headers.get('forwarded'));
	if (forwarded?.proto) {
		return forwarded.proto.toLowerCase();
	}

	const originHeader = request.headers.get('origin');
	if (originHeader) {
		try {
			return new URL(originHeader).protocol.replace(/:$/, '').toLowerCase();
		} catch {
			// ignore malformed origin header
		}
	}

	const refererHeader = request.headers.get('referer');
	if (refererHeader) {
		try {
			return new URL(refererHeader).protocol.replace(/:$/, '').toLowerCase();
		} catch {
			// ignore malformed referer header
		}
	}

	return url.protocol.replace(/:$/, '').toLowerCase();
}

export function isSecureRequest(request: Request, url: URL): boolean {
	return resolveRequestProtocol(request, url) === 'https';
}

/** Build a safe Content-Disposition value for a filename that includes user data. */
export function contentDispositionForFilename(
	filename: string,
	disposition: 'inline' | 'attachment' = 'inline'
): string {
	const normalized = filename
		.normalize('NFKC')
		// Strip HTTP header control characters as well as filename separators.
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f"\\/<>:|?*]/g, '_')
		.replace(/\s+/g, '_')
		.replace(/_+/g, '_')
		.replace(/^\.+/, '')
		.trim();
	const extension = /\.[a-z0-9]{1,8}$/i.exec(normalized)?.[0] ?? '';
	const stem = extension ? normalized.slice(0, -extension.length) : normalized;
	const safeFilename = `${Array.from(stem).slice(0, 120).join('')}${extension}` || 'dokumen.pdf';
	const asciiFallback = safeFilename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
	let encodedFilename: string;
	try {
		encodedFilename = encodeURIComponent(safeFilename);
	} catch {
		// A malformed UTF-16 name should not prevent the document from being served.
		encodedFilename = encodeURIComponent(asciiFallback);
	}
	encodedFilename = encodedFilename.replace(
		/[!'()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`;
}

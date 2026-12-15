type Alamat = BiodataPrintData['orangTua']['alamat'];

function addressKey(text: string) {
	return text
		.trim()
		.toLowerCase()
		.replace(/\s*,\s*/g, ',')
		.replace(/\s+/g, ' ');
}

export function composeOrangTuaAlamat(raw: string | null | undefined, murid: Alamat): Alamat {
	const text = raw?.trim();
	if (!text) return { ...murid };

	// The student form and Excel import copy the address without the province
	// and skip missing fields. Keep the original boundaries, including commas in jalan.
	const fields = [murid.jalan, murid.kelurahan, murid.kecamatan, murid.kabupaten];
	const copied = fields.filter((value) => value.trim() && value.trim() !== 'Belum diisi');
	const key = addressKey(text);
	if (
		key === addressKey(copied.join(',')) ||
		key === addressKey([...copied, murid.provinsi].join(',')) ||
		key === addressKey(murid.jalan)
	) {
		return { ...murid };
	}

	// Separate parent addresses may contain additional street details before the locality.
	// Keep empty positions so a missing village never shifts the district into its place.
	const parts = text.split(',').map((value) => value.trim());
	const lastStreetDetail = parts.findLastIndex((value) =>
		/^r[tw](?:\s*\/\s*rw)?[\s.:-]*\d/i.test(value)
	);
	const endsAtCity =
		murid.kabupaten && addressKey(parts.at(-1) ?? '') === addressKey(murid.kabupaten);
	const streetEnd = Math.max(1, lastStreetDetail + 1, parts.length - (endsAtCity ? 3 : 4));
	const [kelurahan, kecamatan, kabupaten, provinsi] = parts.slice(streetEnd);

	return {
		jalan: parts.slice(0, streetEnd).join(', ') || murid.jalan,
		kelurahan: kelurahan || murid.kelurahan,
		kecamatan: kecamatan || murid.kecamatan,
		kabupaten: kabupaten || murid.kabupaten,
		provinsi: provinsi || murid.provinsi
	};
}

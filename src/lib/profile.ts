export const statusKepegawaianOptions = [
	'CPNS',
	'PNS',
	'PPPK',
	'Honor Pemda',
	'Honorer Sekolah',
	'Guru Tetap Yayasan'
] as const;

export function normalizeEmploymentStatus(value: string | null | undefined): string | null {
	const status = value?.trim();
	if (!status) return null;
	return /^(?:gty(?:\/pty)?|guru tetap yayasan(?: \(gty\))?)$/i.test(status)
		? 'Guru Tetap Yayasan'
		: status;
}

export function missingTeacherProfileFields(
	profile: Pick<
		AuthUser,
		| 'type'
		| 'mustChangePassword'
		| 'namaLengkap'
		| 'pegawaiId'
		| 'tempatLahir'
		| 'tanggalLahir'
		| 'jenisKelamin'
		| 'ijazah'
		| 'tahunIjazah'
		| 'statusKepegawaian'
	>
): string[] {
	if (profile.mustChangePassword || (profile.type !== 'user' && profile.type !== 'wali_kelas')) {
		return [];
	}

	const statusKepegawaian = normalizeEmploymentStatus(profile.statusKepegawaian);
	const hasValue = (value: string | null) => Boolean(value?.trim() && value.trim() !== '-');
	const fields: Array<[boolean, string]> = [
		[Boolean(profile.pegawaiId) || hasValue(profile.namaLengkap), 'Nama lengkap'],
		[hasValue(profile.tempatLahir), 'Tempat lahir'],
		[hasValue(profile.tanggalLahir), 'Tanggal lahir'],
		[profile.jenisKelamin === 'L' || profile.jenisKelamin === 'P', 'Jenis kelamin'],
		[hasValue(profile.ijazah), 'Ijazah terakhir'],
		[
			profile.tahunIjazah != null && profile.tahunIjazah >= 1900 && profile.tahunIjazah <= 3000,
			'Tahun lulus ijazah'
		],
		[statusKepegawaianOptions.some((status) => status === statusKepegawaian), 'Status kepegawaian']
	];
	return fields.filter(([filled]) => !filled).map(([, label]) => label);
}

export type HasilCekRapor = { id: number; nama: string; kelas: string; catatan: string[] };
export function cekIdentitas(m: {
	nama: string;
	nis: string;
	nisn: string;
	tempatLahir: string;
	tanggalLahir: string;
	tanggalMasuk: string;
	pendidikanSebelumnya: string;
	jenisKelamin: string;
	agama: string;
}) {
	const issues: string[] = [];
	const fields = {
		nama: m.nama,
		NIS: m.nis,
		NISN: m.nisn,
		'tempat lahir': m.tempatLahir,
		'tanggal lahir': m.tanggalLahir,
		'tanggal masuk': m.tanggalMasuk,
		'pendidikan sebelumnya': m.pendidikanSebelumnya,
		'jenis kelamin': m.jenisKelamin,
		agama: m.agama
	};
	const missing = Object.entries(fields)
		.filter(([, v]) => !v?.trim() || /^(-|—|belum diisi)$/i.test(v.trim()))
		.map(([key]) => key);
	if (missing.length) issues.push('Identitas belum lengkap · ' + missing.join(', '));
	if (m.nisn && (!/^\d{10}$/.test(m.nisn) || /^0+$/.test(m.nisn)))
		issues.push('Periksa NISN, diperlukan 10 digit.');
	function valid(value: string) {
		if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
		const d = new Date(value + 'T00:00:00Z');
		return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
	}
	if (m.tanggalLahir && !valid(m.tanggalLahir)) issues.push('Tanggal lahir tidak valid.');
	if (m.tanggalMasuk && !valid(m.tanggalMasuk)) issues.push('Tanggal masuk tidak valid.');
	if (valid(m.tanggalMasuk) && valid(m.tanggalLahir) && m.tanggalMasuk <= m.tanggalLahir)
		issues.push('Tanggal masuk harus sesudah tanggal lahir.');
	return issues;
}

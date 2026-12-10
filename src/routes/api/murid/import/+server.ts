import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	MAKS_BERKAS_IMPOR_MURID,
	bacaBerkasMurid,
	rencanakanImporMurid,
	terapkanImporMurid,
	type ModeDuplikatMurid
} from '$lib/server/murid-import';
import { json } from '@sveltejs/kit';
import { isAdminUser } from '../../../pengguna/permissions';

function isValidExtension(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith('.xlsx') || lower.endsWith('.csv');
}

export async function POST({ request, locals }) {
	if (!locals.user) {
		return json({ ok: false, error: 'Silakan login terlebih dahulu.' }, { status: 401 });
	}
	if (!isAdminUser(locals.user)) {
		return json(
			{ ok: false, error: 'Hanya admin atau operator sekolah yang dapat mengimpor data siswa.' },
			{ status: 403 }
		);
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		return json({ ok: false, error: 'Sekolah aktif belum dipilih.' }, { status: 401 });
	}

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	if (!activeSemesterId) {
		return json(
			{
				ok: false,
				error: 'Belum ada semester aktif. Atur semester aktif di menu Akademik terlebih dahulu.'
			},
			{ status: 400 }
		);
	}

	let formData: FormData;
	try {
		formData = await request.formData();
	} catch {
		return json(
			{
				ok: false,
				error: 'Permintaan unggahan tidak bisa dibaca. Pastikan ukuran berkas di bawah 2 MB.'
			},
			{ status: 400 }
		);
	}

	const mode = formData.get('mode')?.toString() === 'apply' ? 'apply' : 'preview';
	const modeDuplikat: ModeDuplikatMurid =
		formData.get('modeDuplikat')?.toString() === 'lewati' ? 'lewati' : 'perbarui';

	const rawDefaultKelas = formData.get('defaultKelasId')?.toString().trim() ?? '';
	let defaultKelasId: number | null = null;
	if (rawDefaultKelas) {
		const parsedId = Number(rawDefaultKelas);
		if (!Number.isInteger(parsedId) || parsedId <= 0) {
			return json({ ok: false, error: 'Pilihan kelas bawaan tidak valid.' }, { status: 400 });
		}
		defaultKelasId = parsedId;
	}

	const file = formData.get('file');
	if (!(file instanceof File) || file.size === 0) {
		return json(
			{ ok: false, error: 'Pilih berkas Excel (.xlsx) atau CSV (.csv) terlebih dahulu.' },
			{ status: 400 }
		);
	}
	if (!isValidExtension(file.name)) {
		return json(
			{
				ok: false,
				error: 'Format berkas belum didukung. Unggah berkas berakhiran .xlsx atau .csv.'
			},
			{ status: 400 }
		);
	}
	if (file.size > MAKS_BERKAS_IMPOR_MURID) {
		return json(
			{
				ok: false,
				error: 'Ukuran berkas melebihi batas 2 MB. Bagi data ke beberapa berkas lalu unggah lagi.'
			},
			{ status: 400 }
		);
	}

	const buffer = Buffer.from(await file.arrayBuffer());
	if (file.name.toLowerCase().endsWith('.xlsx')) {
		if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
			return json(
				{
					ok: false,
					error:
						'Isi berkas bukan format Excel (.xlsx) yang sah. Simpan ulang lewat Excel lalu unggah lagi.'
				},
				{ status: 400 }
			);
		}
	}

	let parsed;
	try {
		parsed = await bacaBerkasMurid(buffer, file.name);
	} catch (err) {
		console.error('[api/murid/import] failed reading file:', err);
		return json(
			{
				ok: false,
				error: 'Berkas tidak bisa dibaca. Pastikan berkas tidak rusak atau terkunci kata sandi.'
			},
			{ status: 400 }
		);
	}

	const rencana = await rencanakanImporMurid({
		sekolahId,
		semesterId: activeSemesterId,
		parsed,
		defaultKelasId,
		modeDuplikat
	});

	if (rencana.galatFatal) {
		return json({ ok: false, error: rencana.galatFatal }, { status: 400 });
	}

	if (mode === 'preview') {
		return json({
			ok: true,
			mode: 'preview',
			sheetNama: parsed.sheetNama,
			kolomTerdeteksi: parsed.kolomTerdeteksi,
			ringkasan: rencana.ringkasan,
			pratinjau: rencana.pratinjau
		});
	}

	const akanDitulis = rencana.toInsert.length + rencana.toUpdate.length;
	if (akanDitulis === 0) {
		return json({
			ok: true,
			mode: 'apply',
			hasil: {
				dibuat: 0,
				diubah: 0,
				dilewati: rencana.ringkasan.tetap,
				gagal: rencana.ringkasan.gagal,
				pesanGagal: []
			},
			message:
				rencana.ringkasan.gagal > 0
					? `Tidak ada siswa yang disimpan (${rencana.ringkasan.gagal} baris gagal validasi).`
					: 'Tidak ada perubahan baru untuk disimpan.'
		});
	}

	const hasil = await terapkanImporMurid(rencana);
	const bagian = [
		hasil.dibuat ? `${hasil.dibuat} siswa baru` : '',
		hasil.diubah ? `${hasil.diubah} siswa diperbarui` : '',
		hasil.dilewati ? `${hasil.dilewati} dilewati` : '',
		hasil.gagal ? `${hasil.gagal} gagal` : ''
	].filter(Boolean);

	return json({
		ok: true,
		mode: 'apply',
		hasil,
		message: bagian.length ? `Impor selesai: ${bagian.join(', ')}.` : 'Impor selesai.'
	});
}

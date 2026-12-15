import { bobotRaporValid, kolomBobotMapel } from '$lib/penilaian-merdeka';
import { bobotMapelEfektif, konfigurasiNilaiDariSekolah } from '$lib/server/nilai-sumatif';
import { json } from '@sveltejs/kit';
import { aturMapelKosong, pengaturanMerdeka } from '$lib/server/bobot-merdeka';
import { isAuthorizedUser } from '../../../pengguna/permissions';

export async function GET({ locals }) {
	if (!locals.sekolah?.id || !locals.user)
		return json({ error: 'Sesi tidak valid.' }, { status: 401 });
	const { bobot, semesterId } = await pengaturanMerdeka(locals.sekolah.id);
	return json({
		semesterId,
		ras: bobot,
		rts: bobotMapelEfektif(kolomBobotMapel(bobot), konfigurasiNilaiDariSekolah(locals.sekolah))
			.bobotRts
	});
}

export async function PUT({ request, locals }) {
	if (!isAuthorizedUser(['informasi_umum_sekolah'], locals.user))
		return json({ error: 'Tidak memiliki izin.' }, { status: 403 });
	const payload = await request.json().catch(() => null);
	if (
		!payload ||
		payload.rapor !== 'ras' ||
		!bobotRaporValid({ lingkup: payload.lingkup, sts: payload.sts, sas: payload.sas }) ||
		payload.hanyaMapelKosong !== true
	) {
		return json(
			{ error: 'Pastikan total bobot F, S, dan AS untuk mapel kosong adalah 100%.' },
			{ status: 400 }
		);
	}
	const result = await aturMapelKosong(locals, payload.semesterId, {
		lingkup: payload.lingkup,
		sts: payload.sts,
		sas: payload.sas
	});
	return result
		? json(result)
		: json({ error: 'Periksa semester aktif dan bobot Sumatif.' }, { status: 400 });
}

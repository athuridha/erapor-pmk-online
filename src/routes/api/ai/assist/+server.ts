import { json } from '@sveltejs/kit';
import {
	appMenuItems,
	menuModulGuru,
	menuModulPembinaEskul,
	menuModulWaliKelas
} from '$lib/components/menu';
import { cleanGuideText, guidePages, moduleNames } from '$lib/ai-guide';
import { getAiSettings } from '$lib/server/ai';
import { askGuide, builtInGuide, inGuideScope, outsideGuide } from '$lib/server/ai-guide';
import { formatAiApiError } from '$lib/server/ai-assist';
import { isAuthorizedUser, resolveRoutePermission } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

const modules = {
	admin: appMenuItems,
	guru: menuModulGuru,
	wali_kelas: menuModulWaliKelas,
	pembina_eskul: menuModulPembinaEskul
};

export const POST: RequestHandler = async ({ locals, request, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	if (!locals.user)
		return json(
			{ message: 'Sesi berakhir. Masuk kembali untuk menggunakan AI Assist.' },
			{ status: 401 }
		);
	if (!request.headers.get('content-type')?.includes('application/json'))
		return json({ message: 'Format permintaan tidak sesuai.' }, { status: 400 });
	const input = await request.json().catch(() => null);
	if (
		typeof input?.question !== 'string' ||
		!input.question.trim() ||
		input.question.length > 600 ||
		typeof input.module !== 'string' ||
		!Object.hasOwn(modules, input.module) ||
		!Array.isArray(input.paths) ||
		input.paths.length > 100
	) {
		return json(
			{ message: 'Periksa pertanyaan dan modul aktif. Gunakan maksimal 600 karakter.' },
			{ status: 400 }
		);
	}
	const moduleId = input.module as keyof typeof modules;
	const visible = new Set(input.paths);
	const user = locals.user;
	// Accept only known static menu names. Never forward client-supplied page text or URLs.
	const catalogs = [
		modules[moduleId],
		...Object.values(modules).filter((m) => m !== modules[moduleId])
	];
	const pages = catalogs.flatMap(guidePages).filter(({ path }, index, all) => {
		if (all.findIndex((p) => p.path === path) !== index) return false;
		if (!visible.has(path)) return false;
		const permission = resolveRoutePermission(path);
		return !permission || isAuthorizedUser([permission], user);
	});
	const question = cleanGuideText(input.question);
	if (!inGuideScope(question)) return json(outsideGuide());
	const context = {
		pages,
		current: pages.find((p) => p.path === input.current),
		moduleName: moduleNames[moduleId],
		question,
		previous: typeof input.previous === 'string' ? input.previous : undefined
	};
	try {
		const settings = await getAiSettings(user);
		if (!settings) return json(builtInGuide(context, 'AI belum diaktifkan oleh admin.'));
		const answer = await askGuide(settings, context);
		return json(answer ?? builtInGuide(context, 'Jawaban AI belum bisa dibaca.'));
	} catch (err) {
		const busy = formatAiApiError(err).status === 429;
		return json(builtInGuide(context, busy ? 'AI sedang sibuk.' : 'Layanan AI belum merespons.'));
	}
};

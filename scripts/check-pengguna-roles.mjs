// Run with node --test scripts/check-pengguna-roles.mjs. Only use in-memory fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { toSnakeCase } from 'drizzle-orm/casing';
import { resolve } from 'node:path';
const lib = resolve('src/lib').replaceAll('\\', '/');
const mocks = {
	'$lib/server/db': 'export default globalThis.penggunaFixture;',
	'$lib/server/db/ensure-ekstrakurikuler': 'export const ensureEkstrakurikulerSchema=()=>{};',
	'$lib/server/db/academic':
		'export const resolveSekolahAcademicContext=()=>({activeSemesterId:5,activeTahunAjaranId:1});',
	'$lib/server/cache': 'export const invalidatePegawaiMasterCache=()=>{};',
	'$lib/admin/master-data.server': 'export const hapusMasterData=()=>{};',
	'$lib/server/guru-import': 'export const bacaDaftarGuruDariBuffer=()=>{};',
	'$lib/utils': 'export const cookieNames={};'
};
test('Akun Pengguna handles legacy roles and one-time teacher resets', async (t) => {
	const server = await createServer({
		configFile: false,
		envDir: false,
		publicDir: false,
		server: { middlewareMode: true, hmr: false, watch: null },
		optimizeDeps: { noDiscovery: true },
		plugins: [
			{
				name: 'test',
				enforce: 'pre',
				resolveId(id) {
					if (Object.hasOwn(mocks, id)) return '\0fixture:' + id;
					if (id.startsWith('$lib/')) return lib + '/' + id.slice(5) + '.ts';
				},
				load(id) {
					if (id.startsWith('\0fixture:')) return mocks[id.slice(9)];
				}
			}
		]
	});
	const client = createClient({ url: 'file::memory:' });
	try {
		const schema = await server.ssrLoadModule('/src/lib/server/db/schema.ts');
		const db = drizzle(client, { casing: 'snake_case', schema });
		globalThis.penggunaFixture = db;
		for (const table of [
			schema.tableAuthUser,
			schema.tableAuthSession,
			schema.tablePegawai,
			schema.tableKelas,
			schema.tableMataPelajaran,
			schema.tableEkstrakurikuler,
			schema.tableSekolah
		]) {
			const { name, columns } = getTableConfig(table);
			const defs = columns.map(
				(c) =>
					'"' +
					(c.keyAsName ? toSnakeCase(c.name) : c.name) +
					'" ' +
					c.getSQLType() +
					(c.primary ? ' PRIMARY KEY' : '')
			);
			await client.execute('CREATE TABLE "' + name + '" (' + defs.join(',') + ')');
		}
		const { load, actions } = await server.ssrLoadModule(
			'/src/routes/(admin)/master-data/pengguna/[[kelompok]]/+page.server.ts'
		);

		const fixtures = [
			{ id: 2, roles: 'null' },
			{ id: 3, roles: null },
			{ id: 4, roles: ['guru'] },
			{ id: 5, roles: ['guru', 'operator'] },
			{ id: 6 }
		];
		for (const { id, roles } of fixtures) {
			await db
				.insert(schema.tablePegawai)
				.values({ id, nama: 'Fixture ' + id, nip: '00123450' + id, sekolahId: 1 });
			await db.insert(schema.tableAuthUser).values({
				id,
				username: 'fixture' + id,
				usernameNormalized: 'fixture' + id,
				type: 'user',
				permissions: [],
				roles,
				pegawaiId: id,
				sekolahId: 1
			});
		}
		const stored = await client.execute('SELECT roles FROM auth_user WHERE id=6');
		assert.equal(stored.rows[0].roles, null);
		const locals = { user: { id: 1, type: 'admin' }, sekolah: { id: 1 } };
		for (const kelompok of [undefined, 'guru', 'operator', 'pembina-eskul']) {
			const page = await load({
				locals,
				params: { kelompok },
				url: new URL('https://fixture.invalid/master-data/pengguna')
			});
			const kinds = new Map(page.baris.map((row) => [row.id, row.jenisReset]));
			if (!kelompok || kelompok === 'guru') {
				for (const id of [2, 3, 4, 6]) assert.equal(kinds.get(id), 'niy');
			}
			if (!kelompok || kelompok === 'operator') assert.equal(kinds.get(5), 'umum');
		}

		const { authenticateUser, hashPassword } =
			await server.ssrLoadModule('/src/lib/server/auth.ts');
		const request = (fields) =>
			new Request('https://fixture.invalid/', {
				method: 'POST',
				body: new URLSearchParams(fields)
			});
		await actions.resetAkun({ locals, request: request({ id: '2', mode: 'niy' }) });
		await actions.resetMassal({ locals, request: request({ ids: JSON.stringify([3, 4]) }) });

		// Existing timed resets must still expire, even after the new policy is deployed.
		const { hash, salt } = hashPassword('001234506');
		const now = Date.now();
		await client.execute({
			sql: 'UPDATE auth_user SET password_hash=?, password_salt=?, must_change_password=1 WHERE id=6',
			args: [`niy:${now + 600_000}:${hash}`, salt]
		});
		t.mock.method(Date, 'now', () => now + 365 * 86_400_000);
		assert.equal(await authenticateUser('fixture6', '001234506'), null);
		for (const id of [2, 3, 4]) {
			const username = 'fixture' + id;
			const niy = '00123450' + id;
			assert.equal(await authenticateUser(username, 'incorrect'), null);
			const user = await authenticateUser(username, niy);
			assert.equal(user?.mustChangePassword, true);
			assert.equal(await authenticateUser(username, niy), null);
		}
	} finally {
		await server.close();
		client.close();
		delete globalThis.penggunaFixture;
	}
});

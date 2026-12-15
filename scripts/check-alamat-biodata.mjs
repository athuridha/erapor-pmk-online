import assert from 'node:assert/strict';
import test from 'node:test';
import { composeOrangTuaAlamat } from '../src/lib/server/pdf/alamat-biodata.ts';

const murid = {
	jalan: 'Jl. Melati, RT 007/RW 004',
	kelurahan: 'Mulyasejati',
	kecamatan: 'Ciampel',
	kabupaten: 'Karawang',
	provinsi: 'Jawa Barat'
};

test('keeps RT/RW in the street when the form omits the province', () => {
	const raw = 'Jl. Melati, RT 007/RW 004, Mulyasejati, Ciampel, Karawang';
	assert.deepEqual(composeOrangTuaAlamat(raw, murid), murid);
	assert.deepEqual(composeOrangTuaAlamat(raw + ', Jawa Barat', murid), murid);
});

test('preserves structured fields skipped by the import and commas in a street', () => {
	const partial = { ...murid, jalan: 'Blok A, Gang Mawar, No. 12', kelurahan: 'Belum diisi' };
	const raw = 'blok A, Gang Mawar, No. 12,  Ciampel, Karawang';
	assert.deepEqual(composeOrangTuaAlamat(raw, partial), partial);
});

test('preserves a distinct parent address with separate RT and RW', () => {
	const raw = 'Jl. Kenanga, RT. 02, RW. 03, Cibadak, Tanah Sareal, Bogor, Jawa Barat';
	assert.deepEqual(composeOrangTuaAlamat(raw, murid), {
		jalan: 'Jl. Kenanga, RT. 02, RW. 03',
		kelurahan: 'Cibadak',
		kecamatan: 'Tanah Sareal',
		kabupaten: 'Bogor',
		provinsi: 'Jawa Barat'
	});
});

test('does not shift a separate address when the province or village is omitted', () => {
	const raw = 'Kp. Baru, RT 002/RW 005, Sukasari, Test District, Test City';
	assert.deepEqual(composeOrangTuaAlamat(raw, murid), {
		...murid,
		jalan: 'Kp. Baru, RT 002/RW 005',
		kelurahan: 'Sukasari',
		kecamatan: 'Test District',
		kabupaten: 'Test City'
	});
	assert.deepEqual(composeOrangTuaAlamat('Jl. Baru, , Ciampel, Karawang, Jawa Barat', murid), {
		...murid,
		jalan: 'Jl. Baru'
	});
});

test('uses the student address for missing data and preserves standard five-part addresses', () => {
	for (const raw of [null, undefined, '  ', murid.jalan]) {
		assert.deepEqual(composeOrangTuaAlamat(raw, murid), murid);
	}
	assert.deepEqual(
		composeOrangTuaAlamat('Jalan A, Desa B, Kecamatan C, Kota D, Provinsi E', murid),
		{
			jalan: 'Jalan A',
			kelurahan: 'Desa B',
			kecamatan: 'Kecamatan C',
			kabupaten: 'Kota D',
			provinsi: 'Provinsi E'
		}
	);
});

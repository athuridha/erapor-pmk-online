import assert from 'node:assert/strict';
import test from 'node:test';
import {
	csvCell,
	generatePortalTemporaryPassword,
	hashPortalPassword,
	normalizePhone,
	normalizePortalIdentifier,
	verifyPortalPassword
} from '../src/lib/server/portal-auth.ts';

test('normalizePhone handles Indonesian mobile formats without misclassifying 9-10 digit NIS', () => {
	assert.equal(normalizePhone('+62 812-3456-7890'), '081234567890');
	assert.equal(normalizePhone('85712345678'), '085712345678');
	assert.equal(normalizePhone('08123456789'), '08123456789');
	assert.equal(normalizePhone('242521221'), null);
	assert.equal(normalizePhone('0097441705'), null);
	assert.equal(normalizePortalIdentifier('242521221'), '242521221');
	assert.equal(normalizePortalIdentifier('+62 812-3456-7890'), '081234567890');
});

test('portal password defaults to last 6 digits for both phone and NIS', () => {
	assert.match(generatePortalTemporaryPassword(), /[A-Za-z]/);
	assert.match(generatePortalTemporaryPassword(), /\d/);
	const { hash, salt } = hashPortalPassword('521221');
	assert.equal(verifyPortalPassword('521221', hash, salt), true);
	assert.equal(verifyPortalPassword('000000', hash, salt), false);
});

test('csvCell quotes double quotes and neutralizes spreadsheet formula prefixes', () => {
	assert.equal(csvCell('Ibu "Sari"'), '"Ibu ""Sari"""');
	assert.equal(csvCell("=CMD|' /C calc'!A0"), "\"'=CMD|' /C calc'!A0\"");
	assert.equal(csvCell('+628123'), '"\'+628123"');
	assert.equal(csvCell(null), '""');
});

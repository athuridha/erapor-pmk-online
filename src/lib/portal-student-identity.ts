export interface PortalStudentIdentity {
	id: number;
	nis: string | null;
	nisn: string | null;
	nama: string;
	tanggal_lahir: string | null;
}

function validNisn(value: string | null) {
	const nisn = value?.trim() ?? '';
	return /^\d{10}$/.test(nisn) && !/^0+$/.test(nisn) ? nisn : '';
}

/** Keep history ownership consistent with the portal's enrollment matching. */
export function samePortalStudent(
	left: PortalStudentIdentity,
	right: PortalStudentIdentity
): boolean {
	if (left.id === right.id) return true;
	const nisn = validNisn(left.nisn);
	const otherNisn = validNisn(right.nisn);
	if (nisn && otherNisn && nisn !== otherNisn) return false;
	const nis = left.nis?.trim() ?? '';
	const sameNis = /[1-9A-Za-z]/.test(nis) && nis === right.nis?.trim();
	if (sameNis && nisn && otherNisn) return true;
	const name = left.nama.trim().replace(/\s+/g, ' ').toLowerCase();
	const birth = left.tanggal_lahir?.trim() ?? '';
	return (
		(sameNis || Boolean(nisn && otherNisn)) &&
		Boolean(name && name === right.nama.trim().replace(/\s+/g, ' ').toLowerCase()) &&
		/^\d{4}-\d{2}-\d{2}$/.test(birth) &&
		birth !== '0000-00-00' &&
		birth === right.tanggal_lahir?.trim()
	);
}

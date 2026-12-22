export interface StudentIdentity {
  id: number;
  studentCode?: string;
  name?: string;
  classId?: string;
}

export interface StudentLinkedRecord {
  studentId?: number;
  studentCode?: string;
  classId?: string;
  name?: string;
}

const norm = (val?: string): string => (val || '').trim().toLowerCase();

/**
 * Strictly match a sale / bus / enrollment record to a specific student.
 * Classes can reuse numeric `student.id` (1, 2, 3...), so matching by `studentId` alone
 * leaks another student's invoices (e.g. demo BIM-2026-001 leaking into BIM-1A-001).
 */
export function isRecordForStudent(
  student: StudentIdentity | null | undefined,
  record: StudentLinkedRecord
): boolean {
  if (!student) return false;

  const stCode = norm(student.studentCode);
  const recCode = norm(record.studentCode);
  if (recCode) {
    return Boolean(stCode) && recCode === stCode;
  }

  const stClass = norm(student.classId);
  const recClass = norm(record.classId);
  if (recClass && stClass && recClass !== stClass) {
    return false;
  }

  const stName = norm(student.name);
  const recName = norm(record.name);

  if (record.studentId !== undefined && record.studentId !== null && record.studentId === student.id) {
    if (recName && stName && recName !== stName) {
      return false;
    }
    return true;
  }

  if (recName && stName && recName === stName) {
    return true;
  }

  return false;
}

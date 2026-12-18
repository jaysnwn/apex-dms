// Who sees what in HR. Super Admin and Manager run employees, holidays, leave and
// attendance; salaries, advances and payroll are the Super Admin's. Everyone else
// sees his own leave and payslips (My HR). The database checks all of it again.
export function hrAccess(role: string) {
  const admin = role === "super_admin" || role === "manager";
  const payroll = role === "super_admin";
  return { admin, payroll };
}

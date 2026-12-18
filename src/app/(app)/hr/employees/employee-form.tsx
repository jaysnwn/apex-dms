"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Input, Label, Select, Textarea } from "@/components/ui";
import { saveEmployee } from "@/lib/hr-actions";
import { WEEKDAYS_SHORT, type Employee } from "@/lib/hr";

type Login = { id: string; full_name: string; role: string; roleLabel: string };

// Add / edit an employee. A login is optional: linking one lets the person see his
// own leave and payslips, and a salesman login can get his incentive with the salary.
export function EmployeeForm({ employee, logins, today }: { employee?: Employee; logins: Login[]; today: string }) {
  const [userId, setUserId] = useState(employee?.user_id ?? "");
  const [offs, setOffs] = useState<number[]>(employee?.weekly_offs ?? [0]);
  const salesman = logins.find((l) => l.id === userId)?.role === "salesman";
  return (
    <ActionForm action={saveEmployee} submitLabel={employee ? "Save" : "Add employee"} className="max-w-3xl">
      {employee && <input type="hidden" name="id" value={employee.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label htmlFor="full_name">Name</Label><Input id="full_name" name="full_name" required maxLength={80} defaultValue={employee?.full_name} autoFocus={!employee} /></div>
        <div><Label htmlFor="emp_code" hint={employee ? undefined : "empty = next number (EMP-001 …)"}>Employee code</Label><Input id="emp_code" name="emp_code" maxLength={20} defaultValue={employee?.emp_code} /></div>
        <div><Label htmlFor="designation">Designation</Label><Input id="designation" name="designation" maxLength={60} placeholder="Salesman, Packer, Accountant …" defaultValue={employee?.designation ?? ""} /></div>
        <div><Label htmlFor="department">Department</Label><Input id="department" name="department" maxLength={60} placeholder="Sales, Warehouse, Office …" defaultValue={employee?.department ?? ""} /></div>
        <div><Label htmlFor="mobile">Mobile</Label><Input id="mobile" name="mobile" inputMode="numeric" maxLength={10} pattern="[6-9][0-9]{9}" defaultValue={employee?.mobile ?? ""} /></div>
        <div>
          <Label htmlFor="pay_mode" hint="how the salary is usually paid">Pay by</Label>
          <Select id="pay_mode" name="pay_mode" defaultValue={employee?.pay_mode ?? ""}>
            <option value="">—</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option>
          </Select>
        </div>
        <div><Label htmlFor="join_date">Joining date</Label><Input id="join_date" name="join_date" type="date" required defaultValue={employee?.join_date ?? today} /></div>
        <div><Label htmlFor="exit_date" hint="only when the person has left">Leaving date</Label><Input id="exit_date" name="exit_date" type="date" defaultValue={employee?.exit_date ?? ""} /></div>
      </div>

      <fieldset className="mt-5">
        <legend className="mb-1.5 text-[13px] font-medium text-text">Weekly off <span className="font-normal text-text-2">not working days, not counted as leave</span></legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS_SHORT.map((d, i) => (
            <label key={d} className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm hover:bg-slate-50 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
              <input type="checkbox" name="weekly_offs" value={i} className="size-4 accent-primary" checked={offs.includes(i)}
                onChange={(e) => setOffs((x) => (e.target.checked ? [...x, i] : x.filter((y) => y !== i)))} />
              {d}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="user_id" hint="optional">DMS login</Label>
          <Select id="user_id" name="user_id" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">No login</option>
            {logins.map((l) => <option key={l.id} value={l.id}>{l.full_name} · {l.roleLabel}</option>)}
          </Select>
          <p className="mt-1 text-xs text-text-2">With a login the person applies for leave and sees his payslips himself.</p>
        </div>
        {salesman && (
          <label className="flex cursor-pointer items-start gap-3 self-end rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
            <input type="checkbox" name="incentive" defaultChecked={employee?.incentive ?? true} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-medium">Pay incentive with the salary</span><span className="block text-xs text-slate-500">Every incentive approved in Routes → Incentives is added to his next payslip.</span></span>
          </label>
        )}
      </div>
      <div className="mt-4"><Label htmlFor="notes">Notes</Label><Textarea id="notes" name="notes" rows={2} maxLength={500} defaultValue={employee?.notes ?? ""} /></div>
    </ActionForm>
  );
}

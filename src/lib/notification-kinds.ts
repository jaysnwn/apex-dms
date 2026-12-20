// The kinds of notification the office can switch off for itself (0072).
// Each switch covers one or more kinds; who gets each kind is decided in the
// database (notify_staff), this list only says which switches a role sees.
// No secrets here: shared by the server page and the browser.

import type { AppRole } from "@/lib/roles";

export type NoteSwitch = { key: string; label: string; hint?: string; kinds: string[]; roles: AppRole[] };
export type NoteGroup = { title: string; switches: NoteSwitch[] };

const OFFICE: AppRole[] = ["super_admin", "manager", "billing"];
const ADMINS: AppRole[] = ["super_admin", "manager"];
const STAFF_ALL: AppRole[] = ["super_admin", "manager", "billing", "warehouse"];

export const NOTE_GROUPS: NoteGroup[] = [
  {
    title: "From the salesman app",
    switches: [
      { key: "order", label: "Orders and quotations", kinds: ["sm_order"], roles: OFFICE },
      { key: "invoice", label: "Invoices", kinds: ["sm_invoice"], roles: OFFICE },
      { key: "payment", label: "Payments collected", kinds: ["sm_payment"], roles: OFFICE },
      { key: "expense", label: "Expenses logged", kinds: ["sm_expense"], roles: OFFICE },
      { key: "checkin", label: "Check-ins at a shop", kinds: ["sm_checkin"], roles: OFFICE },
      { key: "checkout", label: "Check-outs, with the visit's result", kinds: ["sm_checkout"], roles: OFFICE },
      { key: "shop", label: "New shops added", kinds: ["sm_new_shop"], roles: OFFICE },
      { key: "target", label: "Targets and incentive levels reached", kinds: ["sm_target"], roles: ADMINS },
    ],
  },
  {
    title: "Needs a look",
    switches: [
      { key: "leave", label: "Leave requests", kinds: ["leave_request"], roles: ADMINS },
      { key: "return", label: "Returns", kinds: ["return"], roles: ADMINS },
      { key: "replacement", label: "Replacements", kinds: ["replacement"], roles: ADMINS },
      { key: "big", label: "Big orders", hint: "From the amount below", kinds: ["big_order"], roles: ADMINS },
      { key: "late", label: "No check-in by 10:30 am", kinds: ["no_checkin"], roles: ADMINS },
      { key: "summary", label: "The day's summary at 8 pm", kinds: ["summary"], roles: ADMINS },
    ],
  },
  {
    title: "Office check-in",
    switches: [
      { key: "office_in", label: "Check-ins at the office (with Late)", kinds: ["office_in"], roles: ADMINS },
      { key: "office_out", label: "Check-outs, with the day's summary", kinds: ["office_out"], roles: ADMINS },
      { key: "office_field", label: "Start-from-field requests", kinds: ["office_field_request"], roles: ADMINS },
      { key: "office_not_out", label: "Not checked out yesterday (9:15 am)", kinds: ["office_not_out"], roles: ADMINS },
    ],
  },
  {
    title: "Risky changes by someone else",
    switches: [
      { key: "edit", label: "Invoice edited", kinds: ["risky_edit"], roles: ADMINS },
      { key: "cancel", label: "Invoice cancelled", kinds: ["risky_cancel"], roles: ADMINS },
      { key: "delete", label: "Invoice deleted", kinds: ["risky_delete"], roles: ADMINS },
      { key: "date", label: "Invoice or payment date changed", kinds: ["risky_date"], roles: ADMINS },
      { key: "backdated", label: "Invoice or payment dated before yesterday", kinds: ["risky_backdated"], roles: ADMINS },
      { key: "writeoff", label: "Amount written off", kinds: ["risky_writeoff"], roles: ADMINS },
    ],
  },
  {
    title: "Every morning",
    switches: [
      { key: "verify", label: "Collections waiting for verification (9:15 am)", kinds: ["verify_waiting"], roles: ["billing", "manager"] },
      { key: "dispatch", label: "Invoices waiting for dispatch (9:15 am)", kinds: ["dispatch_waiting"], roles: ["billing", "warehouse"] },
    ],
  },
  {
    title: "About you",
    switches: [
      { key: "my_leave", label: "Your leave approved or not", kinds: ["leave_approved", "leave_rejected"], roles: STAFF_ALL },
      { key: "my_expense", label: "Your expenses approved, sent back or paid", kinds: ["expense_approved", "expense_rejected", "expense_returned", "expense_reimbursed"], roles: STAFF_ALL },
      { key: "my_salary", label: "Your salary paid", kinds: ["salary_paid"], roles: STAFF_ALL },
      { key: "my_office", label: "Your check-out reminder (8:30 pm) and office decisions", kinds: ["office_reminder", "office_field_decided"], roles: ["manager"] },
    ],
  },
];

export function groupsFor(role: AppRole): NoteGroup[] {
  return NOTE_GROUPS
    .map((g) => ({ ...g, switches: g.switches.filter((s) => s.roles.includes(role)) }))
    .filter((g) => g.switches.length > 0);
}

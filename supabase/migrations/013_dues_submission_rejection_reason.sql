-- Optional note an admin can attach when a dues submission is not approved.
-- The member sees it on My Dues. Resubmitting the same month clears it.
-- Existing rows stay pending/approved/rejected; the column is nullable.

alter table dues_submissions
  add column if not exists rejection_reason text;

comment on column dues_submissions.rejection_reason is
  'Optional admin note stored when status becomes rejected. Cleared when the member resubmits.';

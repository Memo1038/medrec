-- Approve a doctor after checking the syndicate card.
-- 1) In the line that starts with "and u.email", replace the capital letters between the quotes
--    with the doctor's email. Keep the quotes.
-- 2) Run this in the Supabase dashboard: SQL Editor. It prints one row when it worked, none when the email was not found.
update public.profiles p
   set status = 'approved'
  from auth.users u
 where p.id = u.id
   and p.role = 'doctor'
   and u.email = 'PUT_DOCTOR_EMAIL_HERE'
returning p.id, p.display_name, p.status;

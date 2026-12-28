CREATE TYPE "PayPeriod" AS ENUM ('annual', 'monthly', 'hourly', 'daily');
ALTER TABLE "Job" ADD COLUMN "payPeriod" "PayPeriod";

-- Keep the original amounts in their quoted units. Leave conflicting or
-- unlabeled amounts unclassified until the employer confirms the period.
WITH periods AS (
  SELECT id, array_remove(ARRAY[
    CASE WHEN "salaryDisplay" ~* '(lpa\M|annual(ly)?\M|/ *(yr|year)\M|per year\M)' THEN 'annual' END,
    CASE WHEN "salaryDisplay" ~* '(monthly\M|/ *(mo|month)\M|per month\M)' THEN 'monthly' END,
    CASE WHEN "salaryDisplay" ~* '(hourly\M|/ *(hr|hour)\M|per hour\M)' THEN 'hourly' END,
    CASE WHEN "salaryDisplay" ~* '(daily\M|/ *day\M|per day\M)' THEN 'daily' END
  ], NULL) AS units FROM "Job" WHERE "salaryDisplay" ~ '[0-9]'
)
UPDATE "Job" j SET "payPeriod" = periods.units[1]::"PayPeriod"
FROM periods WHERE j.id = periods.id AND cardinality(periods.units) = 1;

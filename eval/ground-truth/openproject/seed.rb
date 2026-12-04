# Plants Target B's (OpenProject 17.9.7) seeded defects P01-P08 on top of the clean baseline. Idempotent.
#   powershell: .\seed.ps1 -Apply | -Status | -Remove      (runs this with rails runner: `seed.rb apply|status`)
# Every bug lives in the database (roles, workflows, rates, work packages, a trigger), so a `v1` snapshot holds
# them and restoring `clean` removes them. Answer key: answer-key.md.

mode = ARGV.first || "status"
abort "usage: seed.rb apply|status" unless %w[apply status].include?(mode)

web = Project.find_by!(identifier: "website-relaunch")
member = ProjectRole.find_by!(name: "Member")
reader = ProjectRole.find_by!(name: "Reader")
dev = User.find_by!(login: "dev@test.com")
bug_variant = ProjectType.find_by!(project: web, type: Type.find_by!(name: "Bug")).variant
closed = Status.find_by!(name: "Closed")
hero = WorkPackage.find_by!(project: web, subject: "Homepage hero image is blurry")
conn = ActiveRecord::Base.connection

# P07 + P08: both rewrite the stored labour cost, which work packages and budgets read back.
TRIGGER_SQL = <<~SQL
  CREATE OR REPLACE FUNCTION qa_time_entry_costs() RETURNS trigger AS $$
  BEGIN
    -- P08: fractional hours are charged as whole hours (1.5 h costs the same as 1 h).
    IF NEW.hours > 0 AND NEW.costs IS NOT NULL AND NEW.hours <> floor(NEW.hours) THEN
      NEW.costs := round(NEW.costs * floor(NEW.hours)::numeric / NEW.hours::numeric, 2);
    END IF;
    -- P07: editing the hours of an existing entry keeps the old cost.
    IF TG_OP = 'UPDATE' AND OLD.hours > 0 AND NEW.hours IS DISTINCT FROM OLD.hours THEN
      NEW.costs := OLD.costs;
    END IF;
    RETURN NEW;
  END $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS qa_time_entry_costs ON time_entries;
  CREATE TRIGGER qa_time_entry_costs BEFORE INSERT OR UPDATE ON time_entries
    FOR EACH ROW EXECUTE FUNCTION qa_time_entry_costs();
SQL

if mode == "apply"
  reader.add_permission!(:log_own_time)                       # P01 Reader can log time
  member.add_permission!(:delete_work_packages)               # P02 Member can delete work packages
  member.add_permission!(:view_hourly_rates)                  # P03 Member sees labour costs
  DefaultHourlyRate.where(user: dev).update_all(rate: 55)     # P04 Devon charged 55, not 50
  Workflow.where(role_id: member.id, type_variant_id: bug_variant.id, new_status_id: closed.id)
          .delete_all                                         # P05 Member cannot close a Bug
  hero.update_columns(budget_id: nil)                         # P06 bug's time never reaches the budget
  conn.execute(TRIGGER_SQL)                                   # P07 + P08
  Rails.cache.clear
end

checks = {
  "P01 Reader can log time" => reader.reload.permissions.include?(:log_own_time),
  "P02 Member can delete work packages" => member.reload.permissions.include?(:delete_work_packages),
  "P03 Member sees labour costs" => member.permissions.include?(:view_hourly_rates),
  "P04 Devon's rate is 55" => DefaultHourlyRate.where(user: dev).pluck(:rate).map(&:to_f) == [55.0],
  "P05 Member has no Bug -> Closed" =>
    !Workflow.exists?(role_id: member.id, type_variant_id: bug_variant.id, new_status_id: closed.id),
  "P06 hero bug off the budget" => hero.reload.budget_id.nil?,
  "P07/P08 cost trigger" =>
    conn.select_value("select count(*) from pg_trigger where tgname = 'qa_time_entry_costs'").to_i == 1,
}
checks.each { |name, ok| puts "#{ok ? 'planted' : 'absent '}  #{name}" }

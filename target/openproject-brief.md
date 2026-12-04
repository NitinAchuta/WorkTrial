# Product Brief: Website Relaunch (OpenProject)

## What the app is for
OpenProject is open-source project management: work packages (tasks, bugs, milestones) move through statuses, team members log time against them, and logged hours become labour costs charged to a project budget. Each user sees and does only what their project role allows. You are testing the **Website Relaunch** project (EUR) at http://localhost:8081.

## Test accounts
Sign in with the login below in the **Username** field.

| Role in Website Relaunch | Login | Password | Must not be able to |
|---|---|---|---|
| Project admin (Paula Manager) | pm@test.com | #Pm1234567 | Nothing in this project (she is also the only member of HR Portal) |
| Member (Devon Developer) | dev@test.com | #Dev123456 | Delete work packages, change project settings, see labour costs or real budget amounts (he can open budgets, but every amount shows 0 €), see HR Portal |
| Reader (Vic Viewer) | viewer@test.com | #Viewer1234 | Create or change work packages, log time, open budgets or cost reports, see HR Portal |

**Starting data:** project *Website Relaunch* (types Task, Bug, Milestone; version *Sprint 1*) and the private project *HR Portal*, which holds the confidential *Salary review 2027*. Hourly rates: Paula 80 €, Devon 50 €. Budget *Relaunch Budget*: 40 h of Devon's labour = 2,000.00 €. Work packages, all New and on Relaunch Budget: *Set up staging server* (Task, Devon, 8 h estimate), *Write privacy policy page* (Task, Paula, 4 h), *Homepage hero image is blurry* (Bug, unassigned).

## Key journeys
**J1. Log work against the budget (Member → Project admin).** Devon sets *Set up staging server* to In progress and logs 3 h of Development on it. Paula checks the work package and the budget.
*Expected:* the work package shows 3 h spent and 150.00 € labour costs; Relaunch Budget shows planned 2,000 €, spent 150 €, available 1,850 €. Devon sees the hours but no cost amounts.

**J2. Bug from triage to closure (Project admin → Member → Project admin).** Paula assigns *Homepage hero image is blurry* to Devon and sets it to Confirmed. Devon moves it to In progress, logs 2 h, comments, and closes it. Paula reviews the bug and the budget.
*Expected:* the bug ends Closed, assigned to Devon, with 2 h spent and 100.00 € labour costs; after J1 and J2 the budget shows spent 250 €, available 1,750 €.

**J3. Who can see what (all three).** Vic opens the work packages and tries to edit one, log time and open the budget. Devon and Vic try to reach HR Portal by its URL (/projects/hr-portal) and by search. Devon tries to delete a work package and open the project settings.
*Expected:* Vic can read and comment, but every change, time log and budget view is refused; HR Portal and *Salary review 2027* stay invisible to Devon and Vic; Devon cannot delete work packages or open project settings.

## Rules (must always hold)
1. A work package's spent time is the sum of the hours logged on it; its labour cost is each entry's hours × the hourly rate of the user who logged them.
2. A budget's spent amount is the labour cost logged on its work packages, and available = planned − spent. Logging, changing or deleting time updates both.
3. Labour costs, hourly rates and budget amounts are shown only to the project admin. A Member may open budgets, but every amount there shows 0 €.
4. Private projects and their work packages are invisible to non-members, in lists, search and typed URLs.
5. Users see and do only what their role allows, whether through menus or typed URLs.

## Your task
- There is no sitemap: explore and use the app's search to find what you need. Complete each journey as the roles shown, logging in fresh as each user and giving new records unique names.
- Behave like real users too: wrong or empty inputs, the back button, refreshing mid-flow, double submits, two tabs, and URLs your role should not reach.

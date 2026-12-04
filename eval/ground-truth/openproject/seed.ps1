# Plants, checks or removes Target B's seeded defects (runs seed.rb inside the OpenProject container).
#   .\seed.ps1 -Apply     plant P01-P08 on the current database (start from: ..\..\OpenProject\snapshot.ps1 -Restore clean)
#   .\seed.ps1 -Status    show which bugs are present
#   .\seed.ps1 -Remove    restore the clean snapshot (the only full undo)
param([switch]$Apply, [switch]$Status, [switch]$Remove)
$ErrorActionPreference = "Stop"
$container = "openproject-openproject-1"
$snapshot = "C:\My Files\Personal Projects\OpenProject\snapshot.ps1"

if ($Remove) { & $snapshot -Restore clean; return }
$mode = if ($Apply) { "apply" } elseif ($Status) { "status" } else { throw "use -Apply, -Status or -Remove" }
docker cp "$PSScriptRoot\seed.rb" "${container}:/tmp/seed.rb"
docker exec $container bash -c "cd /app && bundle exec rails runner /tmp/seed.rb $mode 2>&1 | grep -v 'INFO --'"

#!/usr/bin/env bash
# Prints a summary of every species in the BirdNET-Pi database:
# detections, days with detections, first/last heard and confidence.
#
# Usage: species_summary.sh [min_confidence] [since YYYY-MM-DD]
#   species_summary.sh            # everything
#   species_summary.sh 0.7        # only detections with confidence >= 0.7
#   species_summary.sh 0 2026-12-01
set -euo pipefail

DB="${BIRDNET_DB:-$HOME/BirdNET-Pi/scripts/birds.db}"
MIN_CONF="${1:-0}"
SINCE="${2:-0000-00-00}"

if ! [[ "$MIN_CONF" =~ ^[0-9]*\.?[0-9]+$ ]]; then
  echo "min_confidence must be a number, e.g. 0.7" >&2
  exit 1
fi
if ! [[ "$SINCE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
  echo "since must be YYYY-MM-DD" >&2
  exit 1
fi

sqlite3 -readonly -header -column "$DB" <<SQL
SELECT MAX(Com_Name)                           AS Art,
       COUNT(*)                                AS Fund,
       COUNT(DISTINCT Date)                    AS Dage,
       substr(MIN(Date || ' ' || Time), 1, 16) AS Første,
       substr(MAX(Date || ' ' || Time), 1, 16) AS Seneste,
       CAST(ROUND(MAX(Confidence) * 100) AS INT) || '%' AS Max,
       CAST(ROUND(AVG(Confidence) * 100) AS INT) || '%' AS Gns
FROM detections
WHERE Confidence >= $MIN_CONF AND Date >= '$SINCE'
GROUP BY Sci_Name
ORDER BY Fund DESC, Art;
SELECT COUNT(DISTINCT Sci_Name) AS Arter_i_alt, COUNT(*) AS Fund_i_alt,
       MIN(Date) AS Fra, MAX(Date) AS Til
FROM detections
WHERE Confidence >= $MIN_CONF AND Date >= '$SINCE';
SQL

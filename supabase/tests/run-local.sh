#!/usr/bin/env bash
# Runs the schema tests against a throwaway local Postgres.
# Usage: PGHOST=/tmp/pgdata PGPORT=54329 PGUSER=postgres ./run-local.sh
set -euo pipefail
cd "$(dirname "$0")"
DB=medrec_test
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f shim.sql
psql -q -v ON_ERROR_STOP=1 -d $DB -f ../migrations/0001_schema.sql
psql -q -v ON_ERROR_STOP=1 -d $DB -f ../migrations/0002_challenges.sql
psql -q -v ON_ERROR_STOP=1 -d $DB -f schema.test.sql 2>&1 | grep -E "ok -|FAIL|ERROR|PASSED" 

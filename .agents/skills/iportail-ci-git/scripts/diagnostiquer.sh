#!/bin/sh
set -eu

usage() { echo 'Usage : diagnostiquer.sh ID_NUMERIQUE [--logs]' >&2; exit 2; }
case ${1:-} in ''|*[!0-9]*) usage ;; esac
case $# in 1) ;; 2) [ "$2" = '--logs' ] || usage ;; *) usage ;; esac

gh run view "$1" --json workflowName,event,headSha,status,conclusion,jobs \
  --jq '([.workflowName, .event, .headSha, .status, .conclusion] | @tsv), (.jobs[] | [.name, .status, .conclusion, .url] | @tsv)'
if [ "$#" -eq 2 ]; then
  gh run view "$1" --log-failed
fi

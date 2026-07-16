# Daytona network-policy smoke task

This task isolates the Daytona provider lifecycle used by Harbor PR #50.

- The environment starts public so installed agents can complete setup.
- The agent runs with the public baseline.
- The verifier phase switches to `no-network` and checks a local file.

The sweep in `smoke/daytona-network-policy-sweep.yaml` runs the baseline agents and the requested model agents once each. The task is intentionally not a production benchmark task.

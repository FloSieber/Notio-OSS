import {spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";

// Build with a deliberately unreachable synthetic database configuration.
// Never load an existing installation's credentials just to compile code.
const result=spawnSync(process.execPath,["node_modules/next/dist/bin/next","build"],{
 stdio:"inherit",
 env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",
  DATABASE_URL:"postgresql://notio_build@127.0.0.1:1/notio_oss_build",
  BETTER_AUTH_URL:"https://notio-build.invalid",
  BETTER_AUTH_SECRET:randomBytes(32).toString("base64"),
  BETTER_AUTH_TRUSTED_PROXIES:""},
});
if(result.error)throw new Error("Unable to start the production build.");
process.exitCode=result.status??1;

import { neovimEvents } from "envim/shared/common/events";
import type { IAcpRegistryAgent } from "envim/shared/common/types/acp";
import type { WorkspaceEmit } from "envim/shared/main/emit";

const ACP_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

// The agents of the registry that the machine of the workspace can run.
export async function loadRegistry(emit: WorkspaceEmit): Promise<IAcpRegistryAgent[] | undefined> {
  const response = await fetch(ACP_REGISTRY_URL);
  if (!response.ok) return;

  const support = await emit.share(neovimEvents.internal.luaCall, "envim_acp_binary_support", []) as {
    npx?: boolean;
    uvx?: boolean;
    platform?: string;
    tar?: boolean;
    unzip?: boolean;
  };
  return (await response.json() as { agents: IAcpRegistryAgent[] }).agents
    .flatMap(agent => {
      if (!agent.name || !agent.distribution) return [];

      const { npx, uvx, binary: binaries } = agent.distribution;
      const binary = support.platform ? binaries?.[support.platform] : undefined;
      const extension = binary?.archive.replace(/[?#].*$/, "").replace(/\.(?:tar\.[a-z0-9]+|tgz)$/i, ".tar").match(/\.([a-z0-9]+)$/i)?.pop()?.toLowerCase();
      const format = extension === "tar" || extension === "zip" ? extension : "binary";

      if (support.npx && npx) {
        return [{
          ...agent,
          package: {
            command: ["npx", "--yes", npx.package, ...(npx.args || [])],
            ...(npx.env ? { env: npx.env } : {})
          }
        }];
      } else if (support.uvx && uvx) {
        return [{
          ...agent,
          package: {
            command: ["uvx", uvx.package, ...(uvx.args || [])],
            ...(uvx.env ? { env: uvx.env } : {})
          }
        }];
      } else if (binary && (format === "binary" || (format === "tar" && support.tar) || (format === "zip" && support.unzip))) {
        return [{
          ...agent,
          package: {
            command: [binary.cmd, ...(binary.args || [])],
            ...(binary.env ? { env: binary.env } : {}),
            archive: binary.archive
          }
        }];
      }

      return [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

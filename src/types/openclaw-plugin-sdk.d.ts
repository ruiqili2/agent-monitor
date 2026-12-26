declare module "openclaw/plugin-sdk" {
  export interface CliCommandBuilder {
    command(name: string): CliCommandBuilder;
    description(desc: string): CliCommandBuilder;
    option(flags: string, desc: string, defaultValue?: string): CliCommandBuilder;
    action<T = Record<string, unknown>>(fn: (opts: T) => void | Promise<void>): CliCommandBuilder;
  }

  export interface GatewayRequestHandlerOptions {
    params?: Record<string, unknown>;
    respond: (ok: boolean, payload?: unknown) => void;
  }

  export interface OpenClawPluginApi {
    pluginConfig?: unknown;
    config?: {
      gateway?: {
        port?: number;
        auth?: {
          token?: string;
        };
      };
    };
    logger: {
      info(msg: string): void;
      warn(msg: string): void;
      error(msg: string): void;
    };
    registerService(service: {
      id: string;
      start: () => Promise<void> | void;
      stop: () => Promise<void> | void;
    }): void;
    registerCli(
      setup: (ctx: { program: CliCommandBuilder }) => void,
      meta?: { commands?: string[] },
    ): void;
    registerGatewayMethod(
      method: string,
      handler: (opts: GatewayRequestHandlerOptions) => void | Promise<void>,
    ): void;
  }
}

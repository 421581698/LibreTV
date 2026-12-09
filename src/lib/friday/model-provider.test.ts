import { describe, expect, it } from "vitest";
import { resolveFridayModelConfig, validateOpenClawGatewayUrl } from "./model-provider";

describe("Friday model provider", () => {
  it("keeps the existing Zhipu provider as the default", () => {
    expect(resolveFridayModelConfig({ ZHIPU_API_KEY: "zhipu-secret" }, "friday")).toEqual({
      providerName: "zhipu",
      apiKey: "zhipu-secret",
      baseURL: "https://open.bigmodel.cn/api/paas/v4",
      modelName: "glm-4-air",
    });
  });

  it("routes each allow-listed assistant through its server-configured OpenClaw agent", () => {
    const env = {
      OPENCLAW_GATEWAY_URL: "https://gateway.example.com/",
      OPENCLAW_GATEWAY_TOKEN: "gateway-secret",
      OPENCLAW_ACCESS_CLIENT_ID: "access-id",
      OPENCLAW_ACCESS_CLIENT_SECRET: "access-secret",
      OPENCLAW_AGENT_FRIDAY: "main",
      OPENCLAW_AGENT_JARVIS: "jarvis",
      OPENCLAW_AGENT_LIN_MEIMEI: "lin-meimei",
    };
    expect(resolveFridayModelConfig(env, "friday").modelName).toBe("openclaw/main");
    expect(resolveFridayModelConfig(env, "jarvis").modelName).toBe("openclaw/jarvis");
    expect(resolveFridayModelConfig(env, "lin-meimei").modelName).toBe("openclaw/lin-meimei");
    expect(resolveFridayModelConfig(env, "friday").headers).toEqual({
      "CF-Access-Client-Id": "access-id",
      "CF-Access-Client-Secret": "access-secret",
    });
  });

  it("requires URL and token together", () => {
    expect(() => resolveFridayModelConfig({
      OPENCLAW_GATEWAY_URL: "https://gateway.example.com",
    }, "friday")).toThrow(/configured together/);
  });

  it("rejects insecure and local gateway URLs", () => {
    expect(() => validateOpenClawGatewayUrl("http://gateway.example.com")).toThrow(/HTTPS/);
    expect(() => validateOpenClawGatewayUrl("https://localhost:18789")).toThrow(/public DNS/);
    expect(() => validateOpenClawGatewayUrl("https://127.0.0.1:18789")).toThrow(/public DNS/);
    expect(() => validateOpenClawGatewayUrl("https://gateway.example.com?token=x")).toThrow(/query/);
  });

  it("requires a Cloudflare Access service token for protected Gateway ingress", () => {
    expect(() => resolveFridayModelConfig({
      OPENCLAW_GATEWAY_URL: "https://gateway.example.com",
      OPENCLAW_GATEWAY_TOKEN: "gateway-secret",
      OPENCLAW_AGENT_FRIDAY: "main",
    }, "friday")).toThrow(/Access service token/);
  });

  it("normalizes the OpenAI-compatible API base path", () => {
    expect(validateOpenClawGatewayUrl("https://gateway.example.com/openclaw/"))
      .toBe("https://gateway.example.com/openclaw/v1");
    expect(validateOpenClawGatewayUrl("https://gateway.example.com/openclaw/v1"))
      .toBe("https://gateway.example.com/openclaw/v1");
  });

  it("does not silently accept an invalid agent ID", () => {
    expect(() => resolveFridayModelConfig({
      OPENCLAW_GATEWAY_URL: "https://gateway.example.com",
      OPENCLAW_GATEWAY_TOKEN: "secret",
      OPENCLAW_ACCESS_CLIENT_ID: "access-id",
      OPENCLAW_ACCESS_CLIENT_SECRET: "access-secret",
      OPENCLAW_AGENT_FRIDAY: "../admin",
    }, "friday")).toThrow(/valid configured agent ID/);
  });

  it("routes to the TianYi provider with the official MaaS default base URL", () => {
    expect(resolveFridayModelConfig({
      TIANYI_API_KEY: "tianyi-secret",
      TIANYI_MODEL: "Xing4.1-Preview",
      ZHIPU_API_KEY: "zhipu-secret",
    }, "friday")).toEqual({
      providerName: "tianyi",
      apiKey: "tianyi-secret",
      baseURL: "https://api-maas.teleai.com.cn/v1",
      modelName: "Xing4.1-Preview",
    });
  });

  it("accepts a custom TianYi base URL and normalizes the /v1 path", () => {
    const config = resolveFridayModelConfig({
      TIANYI_API_KEY: "tianyi-secret",
      TIANYI_MODEL: "Xing4.1-Preview-Free",
      TIANYI_BASE_URL: "https://ai.api.coregpu.cn/",
    }, "friday");
    expect(config.baseURL).toBe("https://ai.api.coregpu.cn/v1");
    expect(config.modelName).toBe("Xing4.1-Preview-Free");
  });

  it("requires TianYi API key and model together", () => {
    expect(() => resolveFridayModelConfig({
      TIANYI_API_KEY: "tianyi-secret",
    }, "friday")).toThrow(/configured together/);
    expect(() => resolveFridayModelConfig({
      TIANYI_MODEL: "Xing4.1-Preview",
    }, "friday")).toThrow(/configured together/);
  });

  it("rejects insecure and local TianYi base URLs", () => {
    const base = { TIANYI_API_KEY: "tianyi-secret", TIANYI_MODEL: "Xing4.1-Preview" };
    expect(() => resolveFridayModelConfig({
      ...base, TIANYI_BASE_URL: "http://api-maas.teleai.com.cn/v1",
    }, "friday")).toThrow(/HTTPS/);
    expect(() => resolveFridayModelConfig({
      ...base, TIANYI_BASE_URL: "https://127.0.0.1/v1",
    }, "friday")).toThrow(/public DNS/);
    expect(() => resolveFridayModelConfig({
      ...base, TIANYI_BASE_URL: "https://api-maas.teleai.com.cn/v1?key=x",
    }, "friday")).toThrow(/query/);
  });

  it("does not silently accept an invalid TianYi model identifier", () => {
    expect(() => resolveFridayModelConfig({
      TIANYI_API_KEY: "tianyi-secret",
      TIANYI_MODEL: "../admin",
    }, "friday")).toThrow(/valid model identifier/);
  });

  it("keeps OpenClaw and FreeLLMAPI ahead of TianYi in provider priority", () => {
    const tianyi = { TIANYI_API_KEY: "tianyi-secret", TIANYI_MODEL: "Xing4.1-Preview" };
    expect(resolveFridayModelConfig({
      ...tianyi,
      OPENCLAW_GATEWAY_URL: "https://gateway.example.com",
      OPENCLAW_GATEWAY_TOKEN: "gateway-secret",
      OPENCLAW_ACCESS_CLIENT_ID: "access-id",
      OPENCLAW_ACCESS_CLIENT_SECRET: "access-secret",
      OPENCLAW_AGENT_FRIDAY: "main",
    }, "friday").providerName).toBe("openclaw");
    expect(resolveFridayModelConfig({
      ...tianyi,
      FREELLMAPI_BASE_URL: "https://freellm.example.com/v1",
      FREELLMAPI_API_KEY: "free-secret",
    }, "friday").providerName).toBe("freellmapi");
  });
});

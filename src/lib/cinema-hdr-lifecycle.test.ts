import { describe, expect, it, vi, afterEach } from 'vitest';
import { startCinemaSdrEnhancedGpu } from './cinema-hdr-webgpu';

afterEach(() => vi.unstubAllGlobals());

describe('Cinema SDR WebGPU initialization lifecycle', () => {
  it('destroys its GPUDevice on late pipeline resolution after the video is detached', async () => {
    let finishPipeline!: (pipeline: {getBindGroupLayout(index: number): unknown}) => void;
    const pipeline = new Promise<{getBindGroupLayout(index: number): unknown}>(
      resolve => { finishPipeline = resolve; },
    );
    const device = {
      createShaderModule: vi.fn(() => ({})),
      createRenderPipelineAsync: vi.fn(() => pipeline),
      pushErrorScope: vi.fn(),
      popErrorScope: vi.fn(async () => null),
      destroy: vi.fn(),
    };
    const context = { configure: vi.fn(), unconfigure: vi.fn() };
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: async () => ({ requestDevice: async () => device }),
        getPreferredCanvasFormat: () => 'bgra8unorm',
      },
    });
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => context }),
    });
    const video = { isConnected: true };
    const host = { isConnected: true };
    const onStatus = vi.fn();
    const initializing = startCinemaSdrEnhancedGpu(
      video as unknown as HTMLVideoElement,
      host as unknown as HTMLElement,
      onStatus,
    );
    await vi.waitFor(() => expect(device.createRenderPipelineAsync).toHaveBeenCalledOnce());
    video.isConnected = false;
    finishPipeline({ getBindGroupLayout: () => ({}) });
    expect(await initializing).toBeNull();
    expect(context.unconfigure).toHaveBeenCalledOnce();
    expect(device.destroy).toHaveBeenCalledOnce();
    expect(onStatus).not.toHaveBeenCalled();
  });
});

/**
 * The local AI setup's view of the graphics card (scripts/lib/gpu.mjs).
 */
import { describe, expect, it } from 'vitest';
import { gpuShareFromPs, parseNvidiaSmi, pickWhisperAsset, recommendOllama, silentWav, whisperUsedGpu } from '../scripts/lib/gpu.mjs';

describe('setting up the local AI for the graphics card', () => {
  it('reads nvidia-smi', () => {
    expect(parseNvidiaSmi('NVIDIA GeForce RTX 4060, 8188, 566.36\r\n')).toEqual({ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 4060', vramMb: 8188, driver: '566.36' });
    expect(parseNvidiaSmi('')).toBeNull();
    expect(parseNvidiaSmi('NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.')).toBeNull();
  });

  it('picks the vision model and window that fit the card whole', () => {
    const rtx4060 = { vramMb: 8188 };
    expect(recommendOllama(rtx4060)).toMatchObject({ model: 'qwen2.5vl:3b', maxCtx: 16384, final: 'qwen2.5:7b' });
    expect(recommendOllama({ vramMb: 12282 })).toMatchObject({ model: 'qwen2.5vl:7b', maxCtx: 16384, fallback: 'qwen2.5vl:3b' });
    expect(recommendOllama({ vramMb: 24564 })).toMatchObject({ model: 'qwen2.5vl:7b', maxCtx: 32768 });
    expect(recommendOllama(null)).toMatchObject({ model: 'qwen2.5vl:3b', maxCtx: 8192 });
  });

  it('takes the CUDA build of whisper.cpp for an NVIDIA card on Windows', () => {
    const assets = [
      { name: 'whisper-bin-Win32.zip' },
      { name: 'whisper-bin-x64.zip' },
      { name: 'whisper-blas-bin-x64.zip' },
      { name: 'whisper-cublas-11.8.0-bin-x64.zip' },
      { name: 'whisper-cublas-12.4.0-bin-x64.zip' },
      { name: 'whisper-bin-ubuntu-x64.tar.gz' },
    ];
    expect(pickWhisperAsset(assets, { platform: 'win32', arch: 'x64', nvidia: true })).toEqual({ name: 'whisper-cublas-12.4.0-bin-x64.zip', gpu: true });
    expect(pickWhisperAsset(assets, { platform: 'win32', arch: 'x64', nvidia: false })).toEqual({ name: 'whisper-bin-x64.zip', gpu: false });
    expect(pickWhisperAsset([{ name: 'whisper-bin-x64.zip' }], { platform: 'win32', arch: 'x64', nvidia: true })).toEqual({ name: 'whisper-bin-x64.zip', gpu: false });
    expect(pickWhisperAsset(assets, { platform: 'linux', arch: 'x64', nvidia: true })).toEqual({ name: 'whisper-bin-ubuntu-x64.tar.gz', gpu: false });
  });

  it('tells a GPU whisper run from a CPU one', () => {
    expect(whisperUsedGpu('ggml_cuda_init: found 1 CUDA devices:\n  Device 0: NVIDIA GeForce RTX 4060')).toBe(true);
    expect(whisperUsedGpu('whisper_backend_init_gpu: using CUDA0 backend')).toBe(true);
    expect(whisperUsedGpu('whisper_init_with_params_no_state: use gpu    = 0')).toBe(false);
    expect(whisperUsedGpu('system_info: n_threads = 16 / 16 | AVX = 1 | AVX2 = 1')).toBe(false);
  });

  it('makes a valid silent WAV and reads /api/ps', () => {
    const wav = silentWav(1);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.length).toBe(44 + 32000);
    expect(gpuShareFromPs({ models: [{ name: 'qwen2.5vl:3b', size: 5e9, size_vram: 5e9 }] }, 'qwen2.5vl:3b')).toBe(1);
    expect(gpuShareFromPs({ models: [{ name: 'qwen2.5vl:7b', size: 9e9, size_vram: 7.2e9 }] }, 'qwen2.5vl:7b')).toBeCloseTo(0.8);
    expect(gpuShareFromPs({ models: [] }, 'qwen2.5vl:3b')).toBeNull();
  });
});

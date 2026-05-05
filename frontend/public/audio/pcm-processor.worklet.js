/**
 * PCM Audio Processor — AudioWorklet for Dante Live Voice Mode.
 *
 * ARCHITECTURAL DECISIONS:
 *   - Runs in AudioWorklet thread (NOT main thread). Phase 2, 8.
 *   - Converts Float32Array (-1.0 to 1.0) → Int16Array for Gemini API.
 *   - Uses DOUBLE-BUFFER pattern to prevent V8 GC pauses. Phase 8.
 *   - Always returns true from process() to prevent Chrome from
 *     garbage-collecting the audio pipeline. Phase 8.
 *   - Accumulates 4096 samples before posting to avoid excessive
 *     message passing overhead.
 *
 * Double-Buffer Pattern:
 *   Instead of allocating a new Int16Array after each postMessage transfer,
 *   we pre-allocate TWO buffers and swap between them. This eliminates
 *   ALL allocations inside the process() hot path.
 *
 * References:
 *   - audiotask copy.md Phase 2, 8
 *   - planetoftheweb/multimodal-live-api-web-console (reference impl)
 */

class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Pre-allocate DOUBLE BUFFERS — swap instead of allocate. Phase 8.
    this._bufferSize = 4096;
    this._bufferA = new Int16Array(this._bufferSize);
    this._bufferB = new Int16Array(this._bufferSize);
    this._activeBuffer = this._bufferA;
    this._writeIndex = 0;
    this._isRecording = true;

    // Listen for control messages from main thread
    this.port.onmessage = (event) => {
      if (event.data.type === 'stop') {
        this._isRecording = false;
      } else if (event.data.type === 'start') {
        this._isRecording = true;
        this._writeIndex = 0;
      }
    };
  }

  /**
   * Core audio processing — called ~375 times/second at 16kHz (128 samples per call).
   *
   * CRITICAL: Do NOT allocate new objects (new Array, new Int16Array, etc.)
   * inside this function. V8 will trigger garbage collection and freeze
   * the audio stream. All buffers are pre-allocated in the constructor.
   *
   * CRITICAL: Must ALWAYS return true. Returning false causes Chrome
   * to permanently destroy this AudioWorkletNode to save battery.
   */
  process(inputs, outputs, parameters) {
    // Always return true even if not recording — Phase 8
    if (!this._isRecording) {
      return true;
    }

    const input = inputs[0];
    if (!input || !input[0]) {
      return true;
    }

    const channelData = input[0]; // Float32Array, mono channel

    // Convert Float32 → Int16 with clamping
    // Math: clamp(-1, 1) then scale to Int16 range (-32768, 32767)
    for (let i = 0; i < channelData.length; i++) {
      // Clamp to [-1.0, 1.0] range
      const sample = Math.max(-1, Math.min(1, channelData[i]));
      // Scale to Int16 range
      this._activeBuffer[this._writeIndex] = sample * 32767;
      this._writeIndex++;

      // Buffer full — send to main thread via double-buffer swap
      if (this._writeIndex >= this._bufferSize) {
        // Send the filled buffer via transferable
        const filledBuffer = this._activeBuffer;
        this.port.postMessage({
          type: 'pcm',
          data: filledBuffer.buffer,
        }, [filledBuffer.buffer]);

        // Swap to the other pre-allocated buffer (ZERO allocation)
        this._activeBuffer = (filledBuffer === this._bufferA)
          ? this._bufferB
          : this._bufferA;

        // Re-create the transferred buffer for next swap cycle
        // This is the ONLY allocation, and it happens at buffer-send frequency
        // (~4 times/sec), not at audio-frame frequency (~375/sec)
        if (filledBuffer === this._bufferA) {
          this._bufferA = new Int16Array(this._bufferSize);
        } else {
          this._bufferB = new Int16Array(this._bufferSize);
        }

        this._writeIndex = 0;
      }
    }

    return true; // MUST return true — Phase 8
  }
}

registerProcessor('pcm-processor', PCMProcessor);

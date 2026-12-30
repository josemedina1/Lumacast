// Junta el sonido en trozos de medio segundo (16 kHz, mono) para el motor de transcripción.
class LumaVoice extends AudioWorkletProcessor {
  constructor() { super(); this.data = new Float32Array(8000); this.size = 0; }
  process([input]) {
    const frames = input[0]?.length || 128;
    for (let i = 0; i < frames; i++) {
      let sum = 0; for (const channel of input) sum += channel[i];
      this.data[this.size++] = input.length ? sum / input.length : 0;
      if (this.size === this.data.length) { this.port.postMessage(this.data, [this.data.buffer]); this.data = new Float32Array(8000); this.size = 0; }
    }
    return true;
  }
}
registerProcessor('luma-voice', LumaVoice);

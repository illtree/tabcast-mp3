// AudioWorkletProcessor: 从音频渲染线程采集无损 Float32 PCM 样本
class PcmProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0].length > 0) {
      const left = new Float32Array(input[0]);
      const right = input[1] ? new Float32Array(input[1]) : new Float32Array(input[0]);
      this.port.postMessage({ left, right }, [left.buffer, right.buffer]);
    }
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);

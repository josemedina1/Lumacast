// Cámara en un círculo sobre la pantalla: se puede arrastrar y sale en el video.
(() => {
  const video = document.getElementById('camera'); let turn = 0;
  async function start() {
    const mine = ++turn;
    try {
      const { id, name } = await lumaRecorder.camera(), found = (await navigator.mediaDevices.enumerateDevices()).find(item => item.kind === 'videoinput' && ((id && item.deviceId === id) || (name && item.label === name)));
      // Algunas cámaras solo admiten un uso a la vez: primero se suelta la anterior.
      video.srcObject?.getTracks().forEach(track => track.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ video: { ...(found ? { deviceId: { exact: found.deviceId } } : {}), width: { ideal: 640 }, height: { ideal: 480 } } });
      if (mine === turn) video.srcObject = stream; else stream.getTracks().forEach(track => track.stop());
    } catch { if (mine === turn) void lumaRecorder.cameraFailed(); }
  }
  lumaRecorder.onCamera(start); void start();
})();

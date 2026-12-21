import { describe, it, expect } from 'vitest';
import { isRecoverableCaptureLoss } from '../../src/main/capture/screen';

describe('isRecoverableCaptureLoss', () => {
  it('reconhece DXGI_ERROR_ACCESS_LOST do ddagrab', () => {
    expect(isRecoverableCaptureLoss('[Parsed_ddagrab_0 @ 0000023cfbcce600] AcquireNextFrame failed: 887a0026\n[in#0/lavfi] Error during demuxing: Generic error in an external library')).toBe(true);
  });
  it('reconhece reinício do driver', () => {
    expect(isRecoverableCaptureLoss('AcquireNextFrame failed: 887a0005')).toBe(true);
  });
  it('não trata outros erros como recuperáveis', () => {
    expect(isRecoverableCaptureLoss('No space left on device')).toBe(false);
    expect(isRecoverableCaptureLoss('Error while opening encoder')).toBe(false);
  });
});

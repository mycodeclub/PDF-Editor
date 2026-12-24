import { TestBed } from '@angular/core/testing';
import { InstallService, manualWay } from './install.service';

describe('manualWay', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  it('knows an iPhone', () => expect(manualWay('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe('iphone'));
  it('knows an iPad that says it is a Mac', () => expect(manualWay(`${mac} Version/18.0 Safari/605.1.15`, 5)).toBe('iphone'));
  it('knows Safari on a Mac', () => expect(manualWay(`${mac} Version/18.0 Safari/605.1.15`, 0)).toBe('mac'));
  it('does not mistake Chrome on a Mac for Safari', () => expect(manualWay(`${mac} Chrome/140.0.0.0 Safari/537.36`, 0)).toBe('unknown'));
});

describe('InstallService', () => {
  const offer = (outcome: string) => {
    const prompt = jasmine.createSpy('prompt').and.resolveTo();
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome }) }),
    );
    return prompt;
  };
  let service: InstallService;
  beforeEach(() => {
    service = TestBed.inject(InstallService);
    service.start();
  });

  it('shows the button only when the browser offers to install, and waits for a press', async () => {
    expect(service.way()).not.toBe('button');
    const prompt = offer('accepted');
    expect(service.way()).toBe('button');
    expect(prompt).not.toHaveBeenCalled();
    await service.ask();
    expect(prompt).toHaveBeenCalledTimes(1);
  });
  it('points to the browser menu after a no', async () => {
    offer('dismissed');
    await service.ask();
    expect(service.way()).toBe('unknown');
  });
  it('knows when the app has been installed', () => {
    window.dispatchEvent(new Event('appinstalled'));
    expect(service.way()).toBe('installed');
  });
});

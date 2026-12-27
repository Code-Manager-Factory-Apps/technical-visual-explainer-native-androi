import type { SourceDocument } from '../contracts/project.ts';

const PAGE_ONE = `# Home Dual-Band Router Setup Guide

## 1. Placement and Physical Connections
WARNING: Use only the power adapter supplied with the router. Unplugging the adapter during a firmware update can damage the device.

1. Place the router on an open shelf at least 30 cm away from thick concrete walls, metal cabinets, and microwave ovens.
2. Connect one end of the Ethernet cable to the modem's LAN port and the other end to the blue WAN port on the router.
3. Plug the power adapter into the router's power jack and connect it to a wall outlet.
4. Wait 60 seconds for the startup self-test to finish.
   If the Internet indicator turns solid green, continue to Step 5. Otherwise, hold the recessed Reset button for 10 seconds until all lights blink, then wait 60 seconds again.`;

const PAGE_TWO = `## 2. Wireless Security and Device Check
CAUTION: Change the default administrator passphrase immediately after signing in so nearby devices cannot alter your settings.

5. On a phone or laptop, open Wi-Fi settings and join the temporary network name printed on the router's bottom label.
6. Open a web browser, enter http://192.168.1.1 in the address bar, and sign in with the setup passphrase from the label.
7. Set a new network name (SSID), choose WPA3 Personal encryption, and create a Wi-Fi passphrase at least 12 characters long.
   If older devices cannot connect to the 5 GHz band, enable the 2.4 GHz band with the same passphrase; otherwise keep Smart Connect active.

## Key Terms and Ports
- WAN Port: The blue Ethernet port that receives the internet connection from your modem.
- SSID: The wireless network name broadcast by your router to nearby devices.
- WPA3: The modern wireless encryption standard that protects traffic against offline guessing.
- Dual-Band: Simultaneous operation on 2.4 GHz (longer range) and 5 GHz (higher speed).`;

/**
 * Built-in, 100% original two-page router setup walkthrough.
 * Works completely offline with zero network requests.
 */
export const ROUTER_SAMPLE_FILE_NAME = 'router-setup-sample.md';

export function createRouterSampleDocument(): SourceDocument {
  const separator = '\n\n';
  const text = `${PAGE_ONE}${separator}${PAGE_TWO}`;
  const pageTwoOffset = PAGE_ONE.length + separator.length;
  return {
    text,
    kind: 'markdown',
    pageOffsets: [0, pageTwoOffset],
    fileName: ROUTER_SAMPLE_FILE_NAME,
  };
}

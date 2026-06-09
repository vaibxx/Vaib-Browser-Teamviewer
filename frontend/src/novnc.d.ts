declare module '@novnc/novnc' {
  export interface RFBCredentials {
    password?: string;
  }

  export interface RFBOptions {
    credentials?: RFBCredentials;
    shared?: boolean;
    repeaterID?: string;
    viewOnly?: boolean;
    onPasswordRequired?: (rfb: any) => void;
  }

  export default class RFB {
    constructor(target: HTMLElement, url: string, options?: RFBOptions);
    disconnect(): void;
    sendCredentials(creds: RFBCredentials): void;
    
    // Properties
    scaleViewport: boolean;
    resizeSession: boolean;
    viewOnly: boolean;

    // Events
    addEventListener(type: string, handler: (e: any) => void): void;
    removeEventListener(type: string, handler: (e: any) => void): void;
  }
}

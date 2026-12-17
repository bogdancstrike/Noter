import { describe, expect, test } from "bun:test";
import { autoCable, baseName, cableArtKey, portName } from "./network";
import type { Cable } from "./types";

describe("baseName for devices without a Packet Tracer name", () => {
  test("a hub, a repeater, a cloud and modems", () => {
    expect(baseName("iso:hub")).toBe("Hub");
    expect(baseName("ciscopng:repeater")).toBe("Repeater");
    expect(baseName("iso:cloud")).toBe("Cloud");
    expect(baseName("iso:modem")).toBe("Modem");
    expect(baseName("classic:cable-modem")).toBe("Cable Modem");
  });

  test("hosts by what they are", () => {
    expect(baseName("iso:laptop")).toBe("Laptop");
    expect(baseName("iso:printer")).toBe("Printer");
    expect(baseName("iso:ip-phone")).toBe("Phone");
    expect(baseName("iso:server")).toBe("Server");
    expect(baseName("iso:workstation")).toBe("PC");
  });

  test("anything else takes the first two words of its name, capitalised", () => {
    expect(baseName("secadc:api-gw")).toBe("API Gateway");
    expect(baseName("classic:firewall-service-module-fwsm")).toBe("Firewall");
    expect(baseName("cisco:tablet")).toBe("Tablet");
    expect(baseName("iso:load-balancer")).toBe("Load Balancer");
    expect(baseName("classic:virtual-switch-controller-vsc3000")).toBe("Switch");
    expect(baseName(null)).toBe("Device");
    expect(baseName("no:such-icon")).toBe("Device");
  });
});

describe("portName for every kind of port", () => {
  test("console ports: hosts have RS 232, devices a Console", () => {
    expect(portName("host", "console", 0)).toBe("RS 232");
    expect(portName("other", "console", 2)).toBe("RS 232-2");
    expect(portName("router", "console", 0)).toBe("Console");
    expect(portName("switch", "console", 1)).toBe("Console1");
  });

  test("modem, coax, async, usb and IoE ports are numbered from their kind", () => {
    expect(portName("modem", "phone", 0)).toBe("Modem0");
    expect(portName("modem", "coax", 1)).toBe("Coaxial1");
    expect(portName("router", "octal", 2)).toBe("Async2");
    expect(portName("host", "usb", 0)).toBe("USB0");
    expect(portName("host", "ioe", 3)).toBe("D3");
  });

  test("a cable it has no port kind for is a plain Port", () => {
    expect(portName("host", "mystery" as Cable, 4)).toBe("Port4");
  });
});

describe("autoCable and cable art", () => {
  test("a router or firewall reaches a cloud over a serial WAN link", () => {
    expect(autoCable("cloud", "router")).toEqual(["serial", "WAN link to a cloud"]);
    expect(autoCable("firewall", "cloud")).toEqual(["serial", "WAN link to a cloud"]);
    expect(autoCable("host", "cloud")).toEqual(["straight", "device to cloud"]);
  });

  test("a serial cable is drawn with the DCE art, others with their own", () => {
    expect(cableArtKey("serial")).toBe("serial_dce");
    expect(cableArtKey("straight")).toBe("straight");
  });
});

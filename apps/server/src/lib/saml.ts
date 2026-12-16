import { createHash, generateKeyPairSync, type KeyObject, randomBytes } from "node:crypto";
import { SignedXml } from "xml-crypto";

export interface SamlAssertionData {
  issuer: string;
  nameId: string;
  email: string;
  name: string;
  audience: string;
  notBefore: string;
  notOnOrAfter: string;
  attributes: Record<string, string>;
}

interface TestIdpKey {
  privateKey: KeyObject;
  publicKeyPem: string;
}

let cachedTestKey: TestIdpKey | null = null;

/** Ephemeral development/test IdP keypair; never used as a production identity provider. */
export function getTestIdpKey(): TestIdpKey {
  if (!cachedTestKey) {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    cachedTestKey = {
      privateKey,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  }
  return cachedTestKey;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function createSignedTestAssertion(input: {
  issuer: string;
  audience: string;
  email: string;
  name?: string;
  now?: Date;
  validitySeconds?: number;
}): string {
  const key = getTestIdpKey();
  const now = input.now ?? new Date();
  const notBefore = new Date(now.getTime() - 60_000).toISOString();
  const notOnOrAfter = new Date(now.getTime() + (input.validitySeconds ?? 300) * 1000).toISOString();
  const assertionId = `_${randomBytes(12).toString("hex")}`;
  const name = input.name ?? input.email.split("@")[0]!;
  const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" IssueInstant="${now.toISOString()}" Version="2.0"><saml:Issuer>${xmlEscape(input.issuer)}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${xmlEscape(input.email)}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${notOnOrAfter}" Recipient="${xmlEscape(input.audience)}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}"><saml:AudienceRestriction><saml:Audience>${xmlEscape(input.audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${xmlEscape(input.email)}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="name"><saml:AttributeValue>${xmlEscape(name)}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
  const signer = new SignedXml({
    privateKey: key.privateKey,
    publicCert: key.publicKeyPem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/2001/10/xml-exc-c14n#",
  });
  signer.addReference({
    xpath: "/*[local-name(.)='Assertion']",
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/2001/10/xml-exc-c14n#"],
  });
  signer.computeSignature(assertion);
  return signer.getSignedXml();
}

export function extractAssertionXml(samlResponseXml: string): string | null {
  const response = decodeSamlResponseIfBase64(samlResponseXml);
  const match = /<(?:[A-Za-z0-9]+:)?Assertion\b[\s\S]*?<\/(?:[A-Za-z0-9]+:)?Assertion>/.exec(response);
  return match ? match[0] : null;
}

function decodeSamlResponseIfBase64(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("<")) return trimmed;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    return decoded.includes("<") ? decoded : trimmed;
  } catch {
    return trimmed;
  }
}

export interface SamlVerificationResult {
  valid: boolean;
  reason?: string;
  data?: SamlAssertionData;
}

export function verifySamlAssertion(
  samlResponse: string,
  certificatePem: string,
  options: { audience: string; issuer?: string; now?: Date; maxClockSkewSeconds?: number },
): SamlVerificationResult {
  const assertionXml = extractAssertionXml(samlResponse);
  if (!assertionXml) return { valid: false, reason: "assertion_missing" };
  const signatureMatch = /<(?:[A-Za-z0-9]+:)?Signature\b[\s\S]*?<\/(?:[A-Za-z0-9]+:)?Signature>/.exec(assertionXml);
  if (!signatureMatch) return { valid: false, reason: "signature_missing" };
  try {
    const verifier = new SignedXml({
      publicCert: certificatePem,
      getCertFromKeyInfo: () => certificatePem,
    });
    verifier.loadSignature(signatureMatch[0]);
    const signatureValid = verifier.checkSignature(assertionXml);
    if (!signatureValid) return { valid: false, reason: "invalid_signature" };
  } catch {
    return { valid: false, reason: "signature_verification_failed" };
  }
  const issuer = xmlUnescape(
    /<(?:[A-Za-z0-9]+:)?Issuer[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?Issuer>/.exec(assertionXml)?.[1]?.trim() ?? "",
  );
  const nameId = xmlUnescape(
    /<(?:[A-Za-z0-9]+:)?NameID[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?NameID>/.exec(assertionXml)?.[1]?.trim() ?? "",
  );
  const audience = xmlUnescape(
    /<(?:[A-Za-z0-9]+:)?Audience(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?Audience>/
      .exec(assertionXml)?.[1]
      ?.trim() ?? "",
  );
  const conditions = /<(?:[A-Za-z0-9]+:)?Conditions\b([^>]*)>/.exec(assertionXml)?.[1] ?? "";
  const notBefore = /NotBefore="([^"]+)"/.exec(conditions)?.[1] ?? "";
  const notOnOrAfter = /NotOnOrAfter="([^"]+)"/.exec(conditions)?.[1] ?? "";
  const now = options.now ?? new Date();
  const skew = (options.maxClockSkewSeconds ?? 60) * 1000;
  if (notBefore && now.getTime() + skew < Date.parse(notBefore))
    return { valid: false, reason: "assertion_not_yet_valid" };
  if (notOnOrAfter && now.getTime() - skew > Date.parse(notOnOrAfter))
    return { valid: false, reason: "assertion_expired" };
  if (!audience || audience !== options.audience) return { valid: false, reason: "invalid_audience" };
  if (options.issuer && issuer !== options.issuer) return { valid: false, reason: "invalid_issuer" };
  const attributes: Record<string, string> = {};
  const attributeRegex =
    /<(?:[A-Za-z0-9]+:)?Attribute\b[^>]*Name="([^"]+)"[^>]*>[\s\S]*?<(?:[A-Za-z0-9]+:)?AttributeValue[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?AttributeValue>/g;
  let attrMatch: RegExpExecArray | null;
  while ((attrMatch = attributeRegex.exec(assertionXml)) !== null) {
    attributes[xmlUnescape(attrMatch[1]!)] = xmlUnescape(attrMatch[2]!.trim());
  }
  const email = attributes.email ?? (nameId.includes("@") ? nameId : "");
  if (!email) return { valid: false, reason: "email_missing" };
  return {
    valid: true,
    data: {
      issuer,
      nameId,
      email,
      name: attributes.name ?? attributes.displayName ?? email.split("@")[0]!,
      audience,
      notBefore,
      notOnOrAfter,
      attributes,
    },
  };
}

export function spMetadataXml(input: {
  entityId: string;
  acsUrl: string;
  sloUrl?: string;
  workspaceSlug: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${xmlEscape(input.entityId)}">
  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${xmlEscape(input.acsUrl)}" index="0" isDefault="true"/>
  </md:SPSSODescriptor>
  <md:Organization><md:OrganizationName xml:lang="pt-BR">Lume Workspace</md:OrganizationName></md:Organization>
</md:EntityDescriptor>`;
}

export function buildAuthnRequest(input: {
  spEntityId: string;
  acsUrl: string;
  idpSsoUrl: string;
  workspaceId: string;
}): string {
  const id = `_${createHash("sha256").update(randomBytes(16)).digest("hex").slice(0, 32)}`;
  const issueInstant = new Date().toISOString();
  const xml = `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" Version="2.0" IssueInstant="${issueInstant}" Destination="${xmlEscape(input.idpSsoUrl)}" AssertionConsumerServiceURL="${xmlEscape(input.acsUrl)}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"><saml:Issuer>${xmlEscape(input.spEntityId)}</saml:Issuer></samlp:AuthnRequest>`;
  return `${input.idpSsoUrl}${input.idpSsoUrl.includes("?") ? "&" : "?"}SAMLRequest=${encodeURIComponent(Buffer.from(xml).toString("base64"))}&RelayState=${encodeURIComponent(input.workspaceId)}`;
}

export function SharingAdvice({ userAgent }: { userAgent: string }) {
  // Choose help text only. Browser identification is not a connectivity test.
  if (/\b(Firefox|LibreWolf)\//i.test(userAgent)) {
    return (
      <p>
        Open <code>about:config</code> and check{" "}
        <code>media.peerconnection.ice.relay_only</code> and{" "}
        <code>media.peerconnection.ice.proxy_only</code>. Set them to{" "}
        <strong>false</strong> only if you allow connections outside a relay or
        proxy. For local network sharing, also check whether{" "}
        <code>media.peerconnection.ice.no_host</code> blocks local addresses.
      </p>
    );
  }

  const vanadium = /\bVanadium\b/i.test(userAgent);
  const chromium = /\b(Chrome|HeadlessChrome|Chromium|Edg|EdgA|OPR)\//i.test(
    userAgent,
  );
  if (vanadium || chromium) {
    // Vanadium can use the same reduced user-agent as Chrome on Android.
    const android = /\bAndroid\b/i.test(userAgent);
    return (
      <p>
        {(vanadium || android) && (
          <>
            In Vanadium, open{" "}
            <strong>
              Settings → Privacy and security → WebRTC IP handling policy
            </strong>
            .{" "}
          </>
        )}
        {!vanadium && (
          <>
            {android ? "In other Chromium browsers, open" : "Open"}{" "}
            <code>chrome://flags/#webrtc-ip-handling-policy</code>.{" "}
          </>
        )}
        Select <strong>Default public interface only</strong> if available.
        Otherwise, check the browser’s WebRTC privacy settings.
      </p>
    );
  }

  return (
    <p>
      Check whether your browser, privacy extensions, VPN or proxy restrict
      direct WebRTC connections. If your settings allow it, try a browser or
      network that supports direct UDP traffic.
    </p>
  );
}

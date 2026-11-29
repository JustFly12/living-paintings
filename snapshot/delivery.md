# Deliver a prepared library to one frame

The curator prepares a library in the studio, then explicitly assigns that revision to the frame. A read-only HTTPS service offers the assigned revision. The Pi pulls it, verifies the files and switches its local library after verification. Playback, Back and Current use the Pi’s local journal.

## Assign a revision

Keep completed revisions in a directory readable by the delivery service. Create a separate private directory for the assignment file. With `PUBLISHED_REVISION_DIR` pointing to a complete revision and `DELIVERY_STATE` to the existing private directory, run:

```sh
node snapshot/assign.mts \
  --revisions "$(dirname "$PUBLISHED_REVISION_DIR")" \
  --revision "$(basename "$PUBLISHED_REVISION_DIR")" \
  --revision-file "$DELIVERY_STATE/current"
```

Assignment checks the index, manifest and image bytes before atomically replacing the selected revision. Repeating it for an earlier verified revision makes that revision available on the next pull. Preparing other libraries in the studio leaves the assignment intact.

## Start the read-only service

Use a certificate issued for the service address and keep its private key on the server. Provision a random device token through a private channel into a protected file on each end. The token is a bearer credential for all artwork in the assigned revision. Keep it outside the artwork, snapshots and Git. To create a new token file in an empty private setup directory:

```sh
(umask 077 && openssl rand -hex 32 > "$DELIVERY_STATE/frame-token")
```

```sh
node snapshot/serve.mts \
  --revisions "$(dirname "$PUBLISHED_REVISION_DIR")" \
  --revision-file "$DELIVERY_STATE/current" \
  --token-file "$DELIVERY_STATE/frame-token" \
  --cert "$FRAME_CERT_CHAIN" --key "$FRAME_TLS_KEY" \
  --host 127.0.0.1 --port 8443
```

This binds to the host’s loopback interface for a local rehearsal. The server rereads the assignment on requests. To rotate the token, provision the replacement on both ends and restart the service. Curator access to the review studio remains local to the Mac.

## Pull and rehearse

On the frame, use the [Pi HTTPS pull command](../pi/README.md) with the HTTPS origin, the device token file and the local store. The normal certificate trust store applies unless the operator supplies a private CA certificate. The frame continues using the last complete library when transfer fails. If the assignment changes during a transfer, retry the pull.

```sh
node --test snapshot/tests/https-roundtrip.test.mts
```

The test starts a loopback TLS service using disposable credentials and synthetic artwork. It assigns the first library, withholds a file from a second revision, checks continued local playback, restores the file, retries the pull and verifies local history navigation.

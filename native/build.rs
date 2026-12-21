fn main() {
    // The Node-API module's link settings, only for the `node` feature (scripts/build-native.ts).
    #[cfg(feature = "node")]
    napi_build::setup();
}

// The simulator version is stamped into every Recording as `coreVersion` and is
// what the verifier checks before trusting a reproduction. It MUST be bumped on
// any change that can alter an outcome: the fixed-timestep update order, the
// stateFn registry, the collision math, or the default physics constants. CI
// guards this by hashing a snapshot of those invariants against the version
// (M2 gate "SIMULATOR_VERSION coupling").
export const SIMULATOR_VERSION = "marbles2d-core@1.1.0";

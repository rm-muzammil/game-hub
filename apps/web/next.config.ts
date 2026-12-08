import { withSerwist } from "@serwist/turbopack";

export default withSerwist({
  distDir: process.env.NEXT_BUILD_DIR ?? ".next",
});

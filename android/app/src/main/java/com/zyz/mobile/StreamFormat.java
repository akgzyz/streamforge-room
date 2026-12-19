package com.zyz.mobile;

final class StreamFormat {
    enum Level {
        ECO(480,20,1500000), STANDARD(720,30,3500000), DETAIL(1080,30,6500000), MOTION(1080,60,11000000);
        final int edge, fps, bits;
        Level(int edge, int fps, int bits) { this.edge=edge; this.fps=fps; this.bits=bits; }
    }

    static final class Policy {
        private final int ceiling;
        private int level, stressed, healthy;
        Policy(int choice) {
            level = choice == 1 ? 0 : choice == 2 ? 2 : 1;
            ceiling = choice == 1 ? 0 : 3;
        }
        Level current() { return Level.values()[level]; }
        // Native congestion control handles short fluctuations. Only change source cost on sustained evidence.
        private static double value(java.util.Map<String,Object> stats,String key) {
            Object n=stats.get(key);
            return n instanceof Number ? ((Number)n).doubleValue() : Double.NaN;
        }
        boolean observe(java.util.Map<String,Object> prev,java.util.Map<String,Object> stats,int heat) {
            if (prev == null || stats.get("id") == null || !stats.get("id").equals(prev.get("id"))) {
                healthy=stressed=0;
                return false;
            }
            double frames = value(stats,"framesEncoded")-value(prev,"framesEncoded");
            double seconds = value(stats,"totalEncodeTime")-value(prev,"totalEncodeTime");
            double cost = seconds*current().fps / frames;
            Object reason = stats.get("qualityLimitationReason");
            boolean stress = heat >= 3 || "cpu".equals(reason) || "bandwidth".equals(reason)
                || (frames > 0 && cost > 0.85);
            boolean margin = level < ceiling && heat >= 0 && heat <= 1 && "none".equals(reason)
                && frames > 0 && seconds >= 0 && cost < 0.4
                && value(stats,"framesPerSecond") >= current().fps * 0.9
                && value(stats,"bandwidth") > Level.values()[level+1].bits * 1.2
                && (level < 2 || Boolean.TRUE.equals(stats.get("powerEfficientEncoder")));
            return sample(stress,margin);
        }
        boolean sample(boolean limited, boolean margin) {
            stressed = limited ? stressed+1 : 0;
            healthy = margin && !limited ? healthy+1 : 0;
            if (stressed >= 3 && level > 0) level--;
            else if (healthy >= 12 && level < ceiling) level++;
            else return false;
            stressed = healthy = 0;
            return true;
        }
    }
    final int width, height;

    StreamFormat(int w, int h, Level level) {
        // Allow full phone displays up to 1080 x 2520, without stretching or upscaling.
        double scale = Math.min(1, Math.min((double)level.edge / Math.min(w,h), (level.edge*7.0/3) / Math.max(w,h)));
        width = Math.max(2, 2 * (int)Math.round(w * scale / 2));
        height = Math.max(2, 2 * (int)Math.round(h * scale / 2));
    }
}

package android.media.audiofx;

/**
 * Só as assinaturas da API 28 que o app usa, para compilar com um SDK mais antigo.
 * NÃO vai dentro do APK: no aparelho vale a classe do próprio Android.
 */
public final class DynamicsProcessing extends AudioEffect {
    public static final int VARIANT_FAVOR_FREQUENCY_RESOLUTION = 0;

    public DynamicsProcessing(int priority, int audioSession, Config cfg) { throw new RuntimeException("Stub!"); }
    public void setInputGainAllChannelsTo(float inputGain) { throw new RuntimeException("Stub!"); }
    public void setMbcAllChannelsTo(Mbc mbc) { throw new RuntimeException("Stub!"); }
    public void setLimiterAllChannelsTo(Limiter limiter) { throw new RuntimeException("Stub!"); }

    public static final class MbcBand {
        public MbcBand(boolean enabled, float cutoffFrequency, float attackTime, float releaseTime,
            float ratio, float threshold, float kneeWidth, float noiseGateThreshold,
            float expanderRatio, float preGain, float postGain) { throw new RuntimeException("Stub!"); }
    }

    public static final class Mbc {
        public Mbc(boolean inUse, boolean enabled, int bandCount) { throw new RuntimeException("Stub!"); }
        public void setBand(int band, MbcBand bandCfg) { throw new RuntimeException("Stub!"); }
    }

    public static final class Limiter {
        public Limiter(boolean inUse, boolean enabled, int linkGroup, float attackTime,
            float releaseTime, float ratio, float threshold, float postGain) { throw new RuntimeException("Stub!"); }
    }

    public static final class Config {
        Config() { }

        public static final class Builder {
            public Builder(int variant, int channelCount, boolean preEqInUse, int preEqBandCount,
                boolean mbcInUse, int mbcBandCount, boolean postEqInUse, int postEqBandCount,
                boolean limiterInUse) { throw new RuntimeException("Stub!"); }
            public Builder setPreferredFrameDuration(float frameDuration) { throw new RuntimeException("Stub!"); }
            public Builder setMbcAllChannelsTo(Mbc mbc) { throw new RuntimeException("Stub!"); }
            public Builder setLimiterAllChannelsTo(Limiter limiter) { throw new RuntimeException("Stub!"); }
            public Config build() { throw new RuntimeException("Stub!"); }
        }
    }
}

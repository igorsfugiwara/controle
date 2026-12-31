package br.com.controle.som;

import android.app.Notification;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.DynamicsProcessing;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.io.FileDescriptor;
import java.io.PrintWriter;

/**
 * Compressor no som geral do aparelho (sessão 0 = tudo que passa pelo mixer do Android).
 *
 *   am start-foreground-service -n br.com.controle.som/.SomService --ei nivel 50     fader: 0 desliga, 100 é o máximo
 *   am start-foreground-service -n br.com.controle.som/.SomService --ei teste 5      abaixa tudo por 5 s e devolve
 *   dumpsys activity service br.com.controle.som/.SomService                         uma linha com o estado
 */
public class SomService extends Service {
    private static final int SOM_GERAL = 0;
    private static final float TESTE_DB = -30f;
    private static final int TESTE_MAX_S = 15;
    /** Volume quase no zero: não adianta (nem convém) compensar além disto. */
    private static final float VOLUME_MIN_DB = -40f;

    private final Handler relogio = new Handler(Looper.getMainLooper());
    private final Runnable fimDoTeste = new Runnable() {
        @Override public void run() { testando = false; aplicar(); }
    };
    private final BroadcastReceiver mudouVolume = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { if (efeito != null) aplicar(); }
    };

    private AudioManager audio;
    private DynamicsProcessing efeito;
    private int nivel = 0;
    private boolean testando = false;
    private float volumeDb = 0f;
    private String erro = "";
    private int pedido = 0;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        registerReceiver(mudouVolume, new IntentFilter("android.media.VOLUME_CHANGED_ACTION"));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(1, new Notification.Builder(this)
            .setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setContentTitle("Controle: compressor de som ligado")
            .build());
        if (intent == null) { aplicar(); return START_NOT_STICKY; }

        pedido = intent.getIntExtra("pedido", 0);
        int segundos = intent.getIntExtra("teste", 0);
        relogio.removeCallbacks(fimDoTeste);
        testando = segundos > 0;
        if (testando) {
            // Trava: o som volta sozinho mesmo que o computador suma no meio do teste.
            relogio.postDelayed(fimDoTeste, Math.min(TESTE_MAX_S, segundos) * 1000L);
        } else {
            nivel = Math.max(0, Math.min(100, intent.getIntExtra("nivel", nivel)));
        }
        aplicar();
        // Se o Android matar o app por falta de memória, volta com o último nível do fader.
        return testando ? START_NOT_STICKY : START_REDELIVER_INTENT;
    }

    private void aplicar() {
        if (nivel == 0 && !testando) {
            soltar();
            stopForeground(true);
            // O serviço fica parado (sem efeito e sem notificação) para a ponte ainda poder ler o estado.
            return;
        }
        try {
            if (efeito == null) efeito = criar();
            volumeDb = volumeAtual();
            if (testando) {
                efeito.setMbcAllChannelsTo(faixas(0f, false));
                efeito.setLimiterAllChannelsTo(limiter(0f, 0f, false));
                efeito.setInputGainAllChannelsTo(TESTE_DB);
            } else {
                // O volume do aparelho entra ANTES do efeito. Sem compensar, baixar o volume
                // desligaria o compressor aos poucos: sobe na entrada e desce igual na saída.
                float t = Curva.t(nivel);
                efeito.setLimiterAllChannelsTo(limiter(t, volumeDb, true));
                efeito.setMbcAllChannelsTo(faixas(t, true));
                efeito.setInputGainAllChannelsTo(-volumeDb);
            }
            int r = efeito.setEnabled(true);
            erro = r == AudioEffect.SUCCESS ? "" : "setEnabled devolveu " + r;
        } catch (RuntimeException e) {
            soltar();
            erro = e.toString();
        }
    }

    private static DynamicsProcessing criar() {
        DynamicsProcessing.Config config = new DynamicsProcessing.Config.Builder(
                DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2,
                false, 0,
                true, Curva.FAIXAS,
                false, 0,
                true)
            .setPreferredFrameDuration(Curva.QUADRO_MS)
            .setMbcAllChannelsTo(faixas(0f, false))
            .setLimiterAllChannelsTo(limiter(0f, 0f, false))
            .build();
        return new DynamicsProcessing(Integer.MAX_VALUE, SOM_GERAL, config);
    }

    private static DynamicsProcessing.Mbc faixas(float t, boolean ligado) {
        DynamicsProcessing.Mbc mbc = new DynamicsProcessing.Mbc(true, ligado, Curva.FAIXAS);
        for (int f = 0; f < Curva.FAIXAS; f++) {
            mbc.setBand(f, new DynamicsProcessing.MbcBand(true, Curva.CORTE_HZ[f], Curva.ATAQUE_MS[f],
                Curva.SOLTA_MS[f], Curva.razao(f, t), Curva.limiar(f, t), Curva.JOELHO_DB,
                Curva.PORTAO_DB, Curva.EXPANSOR, 0f, Curva.ganho(f, t)));
        }
        return mbc;
    }

    /** Os dois canais no mesmo grupo (0): segura esquerda e direita juntas, sem a imagem andar. */
    private static DynamicsProcessing.Limiter limiter(float t, float volumeDb, boolean ligado) {
        return new DynamicsProcessing.Limiter(true, ligado, 0, Curva.LIMITE_ATAQUE_MS, Curva.LIMITE_SOLTA_MS,
            Curva.LIMITE_RAZAO, Curva.teto(t), Curva.folga(t) + volumeDb);
    }

    /** Quanto o volume do aparelho está tirando do som, em dB (0 = no máximo). */
    private float volumeAtual() {
        if (audio.isVolumeFixed()) return 0f;
        try {
            int indice = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
            // Existe desde o Android 9; por reflexão só porque o SDK que compila é mais antigo.
            float db = (Float) AudioManager.class
                .getMethod("getStreamVolumeDb", int.class, int.class, int.class)
                .invoke(audio, AudioManager.STREAM_MUSIC, indice, saida());
            return Float.isNaN(db) ? 0f : Math.max(VOLUME_MIN_DB, Math.min(0f, db));
        } catch (ReflectiveOperationException e) {
            return 0f;
        }
    }

    /** Por onde o som está saindo: fone ou caixa Bluetooth, depois HDMI, senão o alto-falante. */
    private int saida() {
        int melhor = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
        for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int tipo = d.getType();
            if (tipo == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return tipo;
            if (tipo == AudioDeviceInfo.TYPE_HDMI || tipo == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) melhor = tipo;
        }
        return melhor;
    }

    private void soltar() {
        if (efeito != null) {
            try { efeito.setEnabled(false); } catch (RuntimeException ignorado) { }
            efeito.release();
        }
        efeito = null;
    }

    @Override
    public void onDestroy() {
        relogio.removeCallbacks(fimDoTeste);
        unregisterReceiver(mudouVolume);
        soltar();
        super.onDestroy();
    }

    /** Uma linha que a ponte lê com "dumpsys activity service". O erro vai por último, até o fim da linha. */
    @Override
    protected void dump(FileDescriptor fd, PrintWriter saida, String[] args) {
        boolean ligado = false;
        boolean controla = false;
        try {
            ligado = efeito != null && efeito.getEnabled();
            controla = efeito != null && efeito.hasControl();
        } catch (RuntimeException e) {
            erro = e.toString();
        }
        saida.println("CONTROLE_SOM pedido=" + pedido + " nivel=" + nivel + " teste=" + testando
            + " ligado=" + ligado + " controla=" + controla + " volume=" + volumeDb
            + " erro=" + erro.replace('\n', ' '));
    }
}

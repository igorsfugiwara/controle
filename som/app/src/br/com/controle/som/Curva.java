package br.com.controle.som;

/**
 * Do fader (0 a 100) para os números do compressor. Sem nada do Android aqui dentro, para dar
 * para medir no computador. Níveis em dB: 0 é o máximo do aparelho, e negativo é mais baixo.
 *
 * Duas faixas: o estrondo (grave) é segurado à parte, sem puxar a voz para baixo junto com ele.
 */
final class Curva {
    static final int GRAVE = 0, VOZ = 1;
    static final int FAIXAS = 2;

    /**
     * Janela de análise. Com 40 ms o grave sai limpo; com 10 ms (o padrão do Android) ele distorce.
     * O preço é o som atrasar uns 40 ms, que não se percebe na boca do ator.
     */
    static final float QUADRO_MS = 40f;

    static final float[] CORTE_HZ = { 200f, 20000f };
    static final float[] ATAQUE_MS = { 20f, 3f };  // rápido: pega a explosão no começo dela
    static final float[] SOLTA_MS = { 400f, 250f }; // devagar: não fica "respirando"
    static final float JOELHO_DB = 8f;
    /** Abaixo disto é chiado de fundo: não vale a pena aumentar tanto. */
    static final float PORTAO_DB = -62f;
    static final float EXPANSOR = 1.6f;

    static final float LIMITE_ATAQUE_MS = 1f, LIMITE_SOLTA_MS = 120f, LIMITE_RAZAO = 20f;

    private Curva() { }

    private static float entre(float de, float ate, float t) { return de + (ate - de) * t; }

    static float t(int nivel) { return Math.max(0, Math.min(100, nivel)) / 100f; }

    /** A partir de que nível começa a segurar. */
    static float limiar(int faixa, float t) { return entre(-20f, faixa == GRAVE ? -38f : -40f, t); }

    /** Quantos dB entram para sair 1. */
    static float razao(int faixa, float t) { return entre(1.2f, faixa == GRAVE ? 5f : 4f, t); }

    /** Quanto o som baixo sobe. O grave sobe menos: é onde mora o estrondo. */
    static float ganho(int faixa, float t) { return (faixa == GRAVE ? 14f : 18f) * t; }

    /** Teto do conjunto, contado pela média do som (o pico fica uns 10 dB acima dela). */
    static float teto(float t) { return entre(-6f, -14f, t); }

    /** Folga no fim da linha, para o estalo de um tiro (mais curto que a janela) não passar de 0. */
    static float folga(float t) { return -4f * Math.min(1f, t / 0.35f); }

    /** Só para medir no computador: imprime os números de um nível. */
    public static void main(String[] args) {
        float t = t(Integer.parseInt(args[0]));
        StringBuilder s = new StringBuilder();
        for (int f = 0; f < FAIXAS; f++) {
            s.append(CORTE_HZ[f]).append(' ').append(ATAQUE_MS[f]).append(' ').append(SOLTA_MS[f]).append(' ')
                .append(razao(f, t)).append(' ').append(limiar(f, t)).append(' ').append(JOELHO_DB).append(' ')
                .append(PORTAO_DB).append(' ').append(EXPANSOR).append(' ').append(ganho(f, t)).append('\n');
        }
        s.append(LIMITE_ATAQUE_MS).append(' ').append(LIMITE_SOLTA_MS).append(' ').append(LIMITE_RAZAO).append(' ')
            .append(teto(t)).append(' ').append(folga(t));
        System.out.println(s);
    }
}

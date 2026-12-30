package me.meeshy.app;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Les partages dont les fichiers temporaires servent encore (#26814). Chacun a
 * son lot : un second partage n'efface plus ceux que le web est en train de lire,
 * et relacher l'un ne touche pas a l'autre. Sans Android : teste sur la JVM
 * ({@code ShareBatchesTest}).
 */
final class ShareBatches<A> {

    private static final class Batch<A> {

        final A announcement;
        final A copy;
        boolean isKnown;
        boolean isTaken;

        Batch(A announcement, A copy) {
            this.announcement = announcement;
            this.copy = copy;
        }
    }

    private final Map<String, Batch<A>> alive = new LinkedHashMap<>();
    private String waiting;

    /** Le partage qui arrive attend le web ; celui que le web n'a jamais su nommer est remplace. */
    synchronized void open(String name, A announcement, A copy) {
        alive.values().removeIf((batch) -> !batch.isKnown);
        alive.put(name, new Batch<>(announcement, copy));
        waiting = name;
    }

    /**
     * L'annonce du partage qui attend ; {@code null} quand il n'y en a pas. Le web
     * lit ses partages l'un apres l'autre : demander celui-ci dit que les
     * precedents sont lus, meme par une page rechargee qui ne les a pas relaches.
     */
    synchronized A announce() {
        Batch<A> batch = waiting == null ? null : alive.get(waiting);
        if (batch == null) {
            return null;
        }
        alive.values().removeIf((other) -> other != batch);
        batch.isKnown = true;
        return batch.announcement;
    }

    /** La copie du lot nomme, une seule fois, meme si un autre partage est arrive depuis ; sans nom, celle du partage qui attend. */
    synchronized A consume(String name) {
        String wanted = name == null ? waiting : name;
        Batch<A> batch = wanted == null ? null : alive.get(wanted);
        if (batch == null || batch.isTaken) {
            return null;
        }
        batch.isKnown = true;
        batch.isTaken = true;
        if (wanted.equals(waiting)) {
            waiting = null;
        }
        return batch.copy;
    }

    /** Le lot nomme est lu ; sans nom, tous ceux qui ont ete pris. */
    synchronized void release(String name) {
        if (name == null) {
            alive.values().removeIf((batch) -> batch.isTaken);
            return;
        }
        alive.remove(name);
        if (name.equals(waiting)) {
            waiting = null;
        }
    }

    /** Les lots a garder sur le disque ; tout autre est un reste. */
    synchronized Set<String> alive() {
        return new HashSet<>(alive.keySet());
    }
}

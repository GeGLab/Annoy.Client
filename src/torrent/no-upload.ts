// The app downloads and never uploads. webtorrent's `uploads: 0` is not enough: it still frees every
// peer when it connects and only takes that back at the next review, 10 seconds later. So here no peer
// is ever freed to ask for pieces, and the message that carries a piece is never sent.
import Wire from "bittorrent-protocol";

Wire.prototype.unchoke = () => undefined;
Wire.prototype.piece = () => undefined;

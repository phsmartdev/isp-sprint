import { createContext, useContext } from 'react';

/** Dentro da TV de sala: a tela mostra só o conteúdo, sem cabeçalho, abas, filtros nem botões. */
export const RoomContext = createContext(false);
export const useInRoom = () => useContext(RoomContext);

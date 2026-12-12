# Entrega — Registro de entregas

Protótipo web instalável para registrar entregas, pagamentos e duração das rotas.

## Abrir o app

Para testar no computador, abra um terminal nesta pasta e execute:

```bash
python3 -m http.server 8000
```

Depois acesse `http://localhost:8000`. Para instalar como aplicativo, publique a pasta em um endereço HTTPS e use a opção **Instalar app** do navegador. O modo instalado oculta a barra de endereço.

## O que funciona nesta versão

- Cria novos registros no topo da lista.
- Guarda data e hora local do computador.
- Sugere endereços já registrados nesta cidade. Com internet, a busca também consulta o OpenStreetMap/Nominatim usando o nome da cidade configurado.
- Registra o valor da entrega, até dois meios de pagamento e o troco solicitado.
- Os campos de moeda começam em `0,00` e inserem os centavos automaticamente enquanto os algarismos são digitados.
- Permite selecionar entregadores cadastrados e incluir entregadores terceirizados.
- Registra saída e chegada e atualiza a cor/tempo da rota.
- Mantém observações, busca e exportação CSV.
- Separa os dados por perfil de cidade **neste navegador/dispositivo** e remove registros com mais de 90 dias.
- Pode abrir offline depois de carregado por HTTPS/localhost; os dados ficam guardados no navegador.
- A abertura agora apresenta uma escolha entre a área de Administrador e as cidades cadastradas. O Administrador pode criar perfis de cidade; a seleção de cidade abre a tela de entregas correspondente.

## Itens que exigem configuração para produção

- A senha de Administrador é apenas uma trava local de interface, salva no navegador. Como o site e o JavaScript são públicos, isso não é uma autenticação segura e não protege contra quem inspecionar ou alterar o código. Para produção, conectar a autenticação a um serviço seguro.
- As cidades não pedem senha; o usuário escolhe o perfil da cidade na tela inicial.
- O botão “Google Drive” ainda não sincroniza. A integração JSON escolhida exige configurar um projeto Google Cloud, habilitar Drive API, criar um OAuth Client ID e autorizar a conta `developer.farmart@gmail.com`. Depois disso, a rotina de sincronização pode ler e atualizar um arquivo JSON por cidade. Para evitar perda de alterações simultâneas, a versão de produção deve verificar a revisão do arquivo antes de gravar e apresentar conflitos.
- Os dados atuais estão apenas no armazenamento do navegador. Faça backup JSON antes de limpar os dados do navegador ou trocar de aparelho.
- As sugestões online usam o serviço público OpenStreetMap/Nominatim e dependem da internet. Endereços já digitados continuam sugeridos offline.

Não inclua senha, token OAuth ou segredo de cliente no código-fonte público.

import { Module, OnModuleInit } from '@nestjs/common';
import { HttpModule, HttpService } from '@nestjs/axios';
import axiosRetry, { exponentialDelay, isNetworkOrIdempotentRequestError } from 'axios-retry';

//HttpModule com timeout e retry automático já configurados — reaproveitado por todo módulo deste
//serviço que precise chamar algo fora dele (CEP, API do Banco Central, api-repasses), em vez de cada um
//importar um HttpModule "cru" sem nenhuma resiliência. O Nest compartilha uma única instância deste
//módulo entre todos que o importam (não é forRootAsync com config variável), então o retry é aplicado
//uma vez só, na mesma instância Axios usada por todos eles.
@Module({
    imports: [HttpModule.register({ timeout: 8000 })],
    exports: [HttpModule],
})
export class HttpResilienteModule implements OnModuleInit {
    constructor(private readonly httpService: HttpService) {}

    onModuleInit() {
        //Backoff exponencial com jitter (padrão de mercado) e só reforça erro de rede ou 5xx em
        //métodos idempotentes — nunca reenvia um POST/PATCH que já pode ter mutado dado no destino.
        axiosRetry(this.httpService.axiosRef, {
            retries: 3,
            retryDelay: exponentialDelay,
            retryCondition: isNetworkOrIdempotentRequestError,
            shouldResetTimeout: true,
        });
    }
}

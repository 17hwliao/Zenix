package com.zenix.musicplayer;

/** Bounded, allocation-free FFT and monophonic YIN primitives for isolated vocals. */
final class KaraokePitchDsp {
    static void fft(float[] re,float[] im,boolean inverse){
        int n=re.length;
        for(int i=1,j=0;i<n;i++){int bit=n>>1;for(; (j&bit)!=0;bit>>=1)j^=bit;j^=bit;
            if(i<j){float t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
        for(int length=2;length<=n;length<<=1){
            double angle=(inverse?2:-2)*Math.PI/length;float wr=(float)Math.cos(angle),wi=(float)Math.sin(angle);
            for(int start=0;start<n;start+=length){float ar=1,ai=0;
                for(int j=0;j<length/2;j++){int a=start+j,b=a+length/2;
                    float br=re[b]*ar-im[b]*ai,bi=re[b]*ai+im[b]*ar;
                    re[b]=re[a]-br;im[b]=im[a]-bi;re[a]+=br;im[a]+=bi;
                    float next=ar*wr-ai*wi;ai=ar*wi+ai*wr;ar=next;}}
        }
        if(inverse)for(int i=0;i<n;i++){re[i]/=n;im[i]/=n;}
    }
    static double[] pitch(float[] audio,int center,int rate){
        int half=256,min=Math.max(2,rate/1100),max=Math.min(half-1,rate/65);
        if(center<half||center+half+max>=audio.length)return null;
        double energy=0;for(int j=center-half;j<center+half;j++)energy+=audio[j]*audio[j];
        energy=Math.sqrt(energy/(half*2));if(energy<.006)return null;
        double[] difference=new double[max+1];double running=0;int best=-1;
        for(int lag=1;lag<=max;lag++){
            double sum=0;for(int j=center-half;j<center+half;j++){double d=audio[j]-audio[j+lag];sum+=d*d;}
            running+=sum;difference[lag]=running>0?sum*lag/running:1;
        }
        for(int lag=min;lag<max;lag++)if(difference[lag]<.15){
            while(lag+1<max&&difference[lag+1]<difference[lag])lag++;best=lag;break;}
        if(best<0)return null;
        double before=difference[Math.max(1,best-1)],at=difference[best],after=difference[Math.min(max,best+1)];
        double denominator=before-2*at+after;
        double offset=Math.abs(denominator)>1e-12?.5*(before-after)/denominator:0;
        double hz=rate/(best+Math.max(-.5,Math.min(.5,offset)));
        return new double[]{69+12*Math.log(hz/440)/Math.log(2),Math.max(0,Math.min(1,1-at)),energy};
    }
}
